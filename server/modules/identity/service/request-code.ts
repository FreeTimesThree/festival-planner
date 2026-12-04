import { DEFAULT_LOCALE, isLocale, type Locale } from '#shared/domain/locale';
import { normalizeAddress } from '#shared/schemas/address';
import { ValidationError } from '#shared/errors';
import { buildLoginCodeMail, MAIL_PRIORITY, MAIL_SENDER, MAIL_STATUS, type MailMessage } from '#modules/messaging';
import { HOUR_MS } from '../config';
import { ABUSE_SIGNAL, codeFromBytes, formatCode, hashCode, ipLimiterKey, TooManyRequestsError } from '../entities';
import { findKnownAddress, hasOpenCodeCreatedSince, insertLoginCode, invalidateOpenCodes, lockAddress } from '../outbound';
import type { IdentityDeps } from './deps';

const MAX_DRAWS = 5;
const DUMMY_CODE = '00000000';

/** `ip` is required: `null` skips the per-IP limit and is meant only for tests and scripts. */
export interface RequestCodeInput { address: string, ip: string | null, locale?: Locale }

/**
 * Budget choice: the limiter records a hit on every allowed check and nothing on a refused one.
 * Checks run IP, pause, hourly, so a refusal records nothing for the keys after it and never more
 * than one hit per key and call. The IP goes first so a flood from one IP cannot burn the budgets
 * of victim addresses. Known and unknown addresses take the same path.
 */
function enforceLimits(deps: IdentityDeps, address: string, source: string | null): void {
  const { limiter, limits } = deps;
  const checks = [
    ...(source === null ? [] : [{ key: `ip:${source}`, max: limits.requestsPerIpPerHour, windowMs: HOUR_MS }]),
    { key: `pause:${address}`, max: 1, windowMs: limits.minPauseMs },
    { key: `hour:${address}`, max: limits.requestsPerAddressPerHour, windowMs: HOUR_MS },
  ];
  for (const { key, max, windowMs } of checks) {
    const result = limiter.check(key, { max, windowMs });
    if (!result.allowed) {
      deps.signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, source);
      throw new TooManyRequestsError(result.retryAfterMs);
    }
  }
}

/** Sends scheduled but not yet settled; see `settlePendingMail`. */
const pendingMail = new Set<Promise<void>>();

/**
 * Global hourly cap over all addresses: mails logged in the last hour (all processes) plus those
 * scheduled in this process and not yet settled, which the log may not show yet.
 */
async function globalCapReached(deps: IdentityDeps, now: Date): Promise<boolean> {
  if (deps.loginMails.perHour === undefined) {
    return false;
  }
  const logged = await deps.loginMails.countSince(new Date(now.getTime() - HOUR_MS));
  return logged + pendingMail.size >= deps.loginMails.perHour;
}

/**
 * Sends the mail without making the caller wait for SMTP. The promise never rejects: errors are
 * logged with a fixed text (neither address nor message, both could contain the address).
 */
function scheduleMail(deps: IdentityDeps, mail: MailMessage, source: string | null): void {
  const task: Promise<void> = (async () => {
    try {
      const result = await deps.mailer.send(mail, { priority: MAIL_PRIORITY.IMMEDIATE, sender: MAIL_SENDER.CODES });
      if (result.status === MAIL_STATUS.FAILED) {
        deps.signals.record(ABUSE_SIGNAL.REQUEST_ERROR, source);
        console.warn('login code mail failed');
      }
    }
    catch {
      deps.signals.record(ABUSE_SIGNAL.REQUEST_ERROR, source);
      console.warn('login code mail failed');
    }
  })().finally(() => pendingMail.delete(task));
  pendingMail.add(task);
}

/** Resolves when all mails scheduled before the call have settled. Never rejects. For tests and graceful shutdown. */
export async function settlePendingMail(): Promise<void> {
  await Promise.allSettled([...pendingMail]);
}

/** Known person locale if valid, else the request locale if valid, else the default. */
function mailLocale(stored: unknown, requested: unknown): Locale {
  if (isLocale(stored)) {
    return stored;
  }
  if (isLocale(requested)) {
    return requested;
  }
  return DEFAULT_LOCALE;
}

/**
 * Creates and mails a code unless a fresh one exists or the mail cap is reached; both give the
 * same answer to the caller, who never learns which case applied.
 */
async function issueCode(deps: IdentityDeps, address: string, requestLocale: unknown, source: string | null): Promise<void> {
  const known = await findKnownAddress(deps.db, address);
  if (!known.known) {
    // Same CPU work as the known path, result unused.
    hashCode(deps.secret, address, DUMMY_CODE);
    // Operator hint only: the caller gets the same answer as for a known address. Fixed text, no address, no IP.
    console.info('login code requested for an unknown address, NOOP');
    return;
  }

  let capReached = false;
  const code = await deps.db.transaction(async (tx) => {
    await lockAddress(tx, address);
    // The clock is read after the lock wait so "fresh" and the expiry refer to the real creation time.
    const now = deps.clock();
    if (await hasOpenCodeCreatedSince(tx, address, now, new Date(now.getTime() - deps.limits.freshCodeWindowMs))) {
      return null;
    }
    // Before the per-address check so a refused request does not burn the address budget. A manager release does not reset it.
    if (await globalCapReached(deps, now)) {
      capReached = true;
      return null;
    }
    const cap = deps.limiter.check(`mail:${address}`, { max: deps.limits.mailsPerAddressPerHour, windowMs: HOUR_MS });
    if (!cap.allowed) {
      capReached = true;
      return null;
    }

    await invalidateOpenCodes(tx, address, now);
    for (let i = 0; i < MAX_DRAWS; i++) {
      const candidate = codeFromBytes(deps.random(8));
      const stored = await insertLoginCode(tx, {
        address,
        codeHash: hashCode(deps.secret, address, candidate),
        expiresAt: new Date(now.getTime() + deps.limits.codeTtlMs),
        createdAt: now,
      });
      if (stored) {
        return candidate;
      }
    }
    throw new Error('login code: no free code after 5 draws');
  });
  if (capReached) {
    deps.signals.record(ABUSE_SIGNAL.MAIL_CAP_REACHED, source);
  }
  if (code === null) {
    return;
  }

  scheduleMail(deps, buildLoginCodeMail({
    to: address,
    code: formatCode(code),
    baseUrl: deps.baseUrl,
    locale: mailLocale(known.locale, requestLocale),
    validMinutes: Math.round(deps.limits.codeTtlMs / 60_000),
  }), source);
}

export async function requestCode(deps: IdentityDeps, input: RequestCodeInput): Promise<{ accepted: true }> {
  const startedAt = deps.clock();
  const address = normalizeAddress(input.address);
  if (!address) {
    throw new ValidationError([{ code: 'custom', path: ['address'], message: 'invalid_address', input: input.address }]);
  }
  // Opaque in-memory source key for the signals; never logged.
  const source = input.ip === null ? null : ipLimiterKey(input.ip);
  enforceLimits(deps, address, source);

  // From here on every path (known, unknown, early exits, neutral error) is padded in one place below.
  try {
    await issueCode(deps, address, input.locale, source);
  }
  catch (error) {
    deps.signals.record(ABUSE_SIGNAL.REQUEST_ERROR, source);
    // Neutral on purpose: an error must not tell known from unknown addresses. Fixed text, class name
    // only: messages of database and mail errors can contain the address.
    console.warn(`login code request failed: ${error instanceof Error ? error.constructor.name : 'unknown error'}`);
  }
  const remaining = deps.limits.minResponseMs - (deps.clock().getTime() - startedAt.getTime());
  if (remaining > 0) {
    await deps.sleep(remaining);
  }
  return { accepted: true };
}
