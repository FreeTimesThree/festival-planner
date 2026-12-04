import { MAIL_SEND_OUTCOME } from '#shared/domain/mail-send-outcome';
import type { Database, DbOrTx } from '../../../database';
import {
  MAIL_FAILURE_REASON, MAIL_PRIORITY, MAIL_SENDER, MAIL_STATUS, MailConfigError,
  blockingRowOffset, earliest, exhaustedWindows, windowLimits, windowStart,
  type MailBudget, type MailMessage, type MailPriority, type MailResult, type MailSendOptions, type MailSender, type Mailer,
} from '../entities';
import { createConsoleMailer } from '../outbound/console';
import { createFileMailer } from '../outbound/file';
import {
  attemptAtOffset, countAttemptsByPriority, countAttemptsSince, deleteAttemptsBefore, insertAttempt, lockProvider, setAttemptOutcome,
} from '../outbound/mail-send';
import { createSmtpMailer, type SmtpTransport } from '../outbound/smtp';
import { PURGE_CHUNK_SIZE, deleteInChunks } from './purge';
import { MAIL_TRANSPORT, type MailConfig, type MailProviderConfig } from './config';

/** One sending route: an adapter plus its budget and sender addresses per kind. */
export type RouterProvider = {
  name: string
  mailer: Mailer
  budget: MailBudget
  from?: Partial<Record<MailSender, string>>
};

export type MailRouterDeps = {
  db: Database
  /** In priority order; the first with free budget is used. */
  providers: RouterProvider[]
  /** Share of each hourly budget only `IMMEDIATE` may use (0 to 90). */
  codeReservePercent: number
  clock?: () => Date
};

export type MailRouter = Mailer;

/** Rows of the budget log older than this are deleted by `purgeMailSend` (the largest window is one day). */
export const MAIL_SEND_RETENTION_MS = 2 * 86_400_000;

type Reservation = { reserved: true, id: string } | { reserved: false, retryAt?: Date };

/** Short transaction under the provider lock: count the windows, then insert a `reserved` row if every window has room. */
async function reserve(db: Database, provider: RouterProvider, priority: MailPriority, reservePercent: number, now: Date): Promise<Reservation> {
  return db.transaction(async (tx) => {
    await lockProvider(tx, provider.name);
    const limits = windowLimits(provider.budget, priority, reservePercent);
    const counts = await countAttemptsSince(tx, provider.name, limits.map(l => windowStart(now, l.windowMs)));
    const blocked = exhaustedWindows(limits, counts);
    if (blocked.length === 0) {
      const id = await insertAttempt(tx, { provider: provider.name, priority, attemptedAt: now, outcome: MAIL_SEND_OUTCOME.RESERVED });
      return { reserved: true, id };
    }
    return { reserved: false, retryAt: await freeAt(tx, provider.name, blocked, now) };
  });
}

/** When every exhausted window has room again (latest of them); undefined if a window can never fit (limit 0). */
async function freeAt(
  tx: DbOrTx,
  provider: string,
  blocked: ReturnType<typeof exhaustedWindows>,
  now: Date,
): Promise<Date | undefined> {
  let latest: Date | undefined;
  for (const { limit, count } of blocked) {
    if (limit.limit <= 0) {
      return undefined;
    }
    const at = await attemptAtOffset(tx, provider, windowStart(now, limit.windowMs), blockingRowOffset(count, limit.limit));
    if (!at) {
      return undefined;
    }
    const free = new Date(at.getTime() + limit.windowMs);
    if (!latest || free.getTime() > latest.getTime()) {
      latest = free;
    }
  }
  return latest;
}

function errorClass(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

/**
 * Sends through the first provider with free budget, moving on when a send fails or throws.
 * `IMMEDIATE` never waits: no budget or all failed gives `FAILED`. `DEFERRABLE` gives `DEFERRED` with
 * `retryAt` when at least one provider lacked budget, `FAILED` when every provider was tried and failed.
 * Every attempt is logged in `mail_send` (no address, no text) and counts against the budget, failed ones too.
 */
export function createMailRouter(deps: MailRouterDeps): MailRouter {
  const clock = deps.clock ?? (() => new Date());
  return {
    async send(message: MailMessage, options: MailSendOptions): Promise<MailResult> {
      const sender = options.sender ?? MAIL_SENDER.CODES;
      let failed = false;
      let lackedBudget = false;
      let retryAt: Date | undefined;
      for (const provider of deps.providers) {
        const reservation = await reserve(deps.db, provider, options.priority, deps.codeReservePercent, clock());
        if (!reservation.reserved) {
          lackedBudget = true;
          retryAt = earliest(retryAt, reservation.retryAt);
          continue;
        }
        let sent = false;
        let cause: string = MAIL_FAILURE_REASON.TRANSPORT_ERROR;
        try {
          const result = await provider.mailer.send(message, { priority: options.priority, sender, from: provider.from?.[sender] });
          sent = result.status === MAIL_STATUS.SENT;
          cause = result.reason ?? cause;
        }
        catch (e) {
          cause = errorClass(e);
        }
        try {
          await setAttemptOutcome(deps.db, reservation.id, sent ? MAIL_SEND_OUTCOME.SENT : MAIL_SEND_OUTCOME.FAILED);
        }
        catch (e) {
          // The row stays `reserved` and still counts; the mail itself must not be sent twice.
          console.warn(`mail budget log update failed: ${errorClass(e)}`);
        }
        if (sent) {
          return { status: MAIL_STATUS.SENT, provider: provider.name };
        }
        failed = true;
        console.warn(`mail provider ${provider.name} failed: ${cause}`);
      }
      if (deps.providers.length === 0) {
        return { status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.NO_PROVIDER };
      }
      if (options.priority === MAIL_PRIORITY.DEFERRABLE && lackedBudget && retryAt) {
        return { status: MAIL_STATUS.DEFERRED, retryAt };
      }
      return {
        status: MAIL_STATUS.FAILED,
        reason: failed ? MAIL_FAILURE_REASON.TRANSPORT_ERROR : MAIL_FAILURE_REASON.NO_BUDGET,
      };
    },
  };
}

/** Only these environments may write mails to disk or console. */
const LOCAL_ENVS = ['development', 'test'];

/** Builds the adapter of one configured provider; `smtpTransports` injects transports by provider name, `<name>:invitations` for the invitation login (tests). */
export function createProviderMailer(
  provider: MailProviderConfig,
  nodeEnv: string,
  smtpTransports: Record<string, SmtpTransport> = {},
): Mailer {
  if (provider.type !== MAIL_TRANSPORT.SMTP && !LOCAL_ENVS.includes(nodeEnv)) {
    throw new MailConfigError(`Mail provider ${provider.name}: type ${provider.type} is only allowed for NODE_ENV development or test`);
  }
  switch (provider.type) {
    case MAIL_TRANSPORT.FILE:
      if (!provider.fileDir) {
        throw new MailConfigError(`Mail provider ${provider.name}: no directory for type file`);
      }
      return createFileMailer(provider.fileDir);
    case MAIL_TRANSPORT.CONSOLE:
      return createConsoleMailer();
    case MAIL_TRANSPORT.SMTP: {
      if (!provider.smtpUrl || !provider.fromCodes) {
        throw new MailConfigError(`Mail provider ${provider.name}: SMTP URL and sender are required for smtp`);
      }
      const codes = createSmtpMailer({ url: provider.smtpUrl, from: provider.fromCodes, transport: smtpTransports[provider.name] });
      if (!provider.smtpUrlInvitations || !provider.fromInvitations) {
        return codes;
      }
      // Separate mailboxes per sender address: each kind logs in with its own account.
      const invitations = createSmtpMailer({
        url: provider.smtpUrlInvitations,
        from: provider.fromInvitations,
        transport: smtpTransports[`${provider.name}:invitations`],
      });
      return { send: (message, options) => (options.sender === MAIL_SENDER.INVITATIONS ? invitations : codes).send(message, options) };
    }
    default:
      throw new MailConfigError(`Mail provider ${provider.name}: unknown type`);
  }
}

/** The router for the configured providers, in config order. */
export function createMailRouterFromConfig(
  config: MailConfig,
  db: Database,
  extras: { smtpTransports?: Record<string, SmtpTransport>, clock?: () => Date } = {},
): MailRouter {
  const providers = config.providers.map((p): RouterProvider => ({
    name: p.name,
    mailer: createProviderMailer(p, config.nodeEnv, extras.smtpTransports),
    budget: p.budget,
    from: { [MAIL_SENDER.CODES]: p.fromCodes, [MAIL_SENDER.INVITATIONS]: p.fromInvitations },
  }));
  return createMailRouter({ db, providers, codeReservePercent: config.codeReservePercent, clock: extras.clock });
}

/** Deletes budget-log rows older than two days; called by the worker. Returns the number of rows deleted. */
export async function purgeMailSend(db: DbOrTx, now: Date, chunkSize = PURGE_CHUNK_SIZE): Promise<number> {
  const before = new Date(now.getTime() - MAIL_SEND_RETENTION_MS);
  return deleteInChunks(limit => deleteAttemptsBefore(db, before, limit), chunkSize);
}

/**
 * Login-code mails (priority `immediate`) attempted after `since`, over all providers and processes.
 * Identity uses it for the global hourly cap; it reads the budget log, so no table access leaks out.
 */
export function countLoginMailsSince(db: Database, since: Date): Promise<number> {
  return countAttemptsByPriority(db, MAIL_PRIORITY.IMMEDIATE, since);
}
