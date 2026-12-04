import type { Database, DbOrTx, Tx } from '../../../database';
import { MAIL_OUTBOX_STATUS } from '#shared/domain/mail-outbox-status';
import { MAIL_PRIORITY, MAIL_STATUS, MAIL_FAILURE_REASON, nextStepAfterFailure, senderForKind } from '../entities';
import type { OutboxOutcome } from '../entities';
import {
  claimDue, deleteFailedBefore, deleteSentBefore, finishClaim, insertOutboxRow, releaseStuck, type MailOutboxRow,
} from '../outbound/mail-outbox';
import { OUTBOX_CONFIG } from './outbox-config';
import { PURGE_CHUNK_SIZE, deleteInChunks } from './purge';
import type { MailRouter } from './router';

export type EnqueueMail = {
  kind: string
  to: string
  subject: string
  text: string
  eventId?: string
  personId?: string
};

/** Inserts one `queued` row in the caller's transaction and returns its id. Never sends. */
export async function enqueueMail(tx: DbOrTx, mail: EnqueueMail): Promise<string> {
  return insertOutboxRow(tx, {
    kind: mail.kind,
    toAddress: mail.to,
    subject: mail.subject,
    body: mail.text,
    priority: MAIL_PRIORITY.DEFERRABLE,
    eventId: mail.eventId ?? null,
    personId: mail.personId ?? null,
  });
}

export type OutboxResultHook = (tx: Tx, row: MailOutboxRow, outcome: OutboxOutcome) => Promise<void>;

export type RunQueueDeps = {
  db: Database
  router: MailRouter
  clock: () => Date
  /** Called after a final outcome (`sent` or `failed`) in the transaction of the status update. */
  onResult?: OutboxResultHook
  batchSize: number
};

function errorClass(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

/** Runs the hook in a savepoint so a failing statement cannot abort the status update; errors are logged without details. */
async function callHook(tx: Tx, hook: OutboxResultHook | undefined, row: MailOutboxRow, outcome: OutboxOutcome): Promise<void> {
  if (!hook) {
    return;
  }
  try {
    await tx.transaction(async (sp) => {
      await hook(sp, row, outcome);
    });
  }
  catch (e) {
    console.warn(`mail outbox result hook failed: ${errorClass(e)}`);
  }
}

/** Sends one claimed row and records the result. */
async function sendClaimed(deps: RunQueueDeps, row: MailOutboxRow): Promise<void> {
  let result;
  try {
    result = await deps.router.send(
      { to: row.toAddress, subject: row.subject, text: row.body },
      { priority: MAIL_PRIORITY.DEFERRABLE, sender: senderForKind(row.kind) },
    );
  }
  catch (e) {
    result = { status: MAIL_STATUS.FAILED, reason: errorClass(e) };
  }
  const now = deps.clock();
  await deps.db.transaction(async (tx) => {
    if (result.status === MAIL_STATUS.SENT) {
      const provider = result.provider ?? 'unknown';
      const done = await finishClaim(tx, row.id, { status: MAIL_OUTBOX_STATUS.SENT, sentAt: now, provider, claimedAt: null });
      if (done) {
        await callHook(tx, deps.onResult, done, { status: 'sent', provider });
      }
      return;
    }
    if (result.status === MAIL_STATUS.DEFERRED && result.retryAt) {
      await finishClaim(tx, row.id, { status: MAIL_OUTBOX_STATUS.QUEUED, nextAttemptAt: result.retryAt, claimedAt: null });
      return;
    }
    const error = result.reason ?? MAIL_FAILURE_REASON.TRANSPORT_ERROR;
    const attempts = row.attempts + 1;
    const step = nextStepAfterFailure(attempts, now, OUTBOX_CONFIG.maxAttempts, OUTBOX_CONFIG.backoffMs);
    if (step.final) {
      const done = await finishClaim(tx, row.id, { status: MAIL_OUTBOX_STATUS.FAILED, attempts, lastError: error, claimedAt: null });
      if (done) {
        await callHook(tx, deps.onResult, done, { status: 'failed', error });
      }
      return;
    }
    await finishClaim(tx, row.id, {
      status: MAIL_OUTBOX_STATUS.QUEUED, attempts, lastError: error, nextAttemptAt: step.retryAt, claimedAt: null,
    });
  });
}

/**
 * One pass of the worker: frees stuck claims, claims due rows (committed before sending), sends each through the
 * router with `DEFERRABLE`. Returns the number of rows processed.
 */
export async function runQueueOnce(deps: RunQueueDeps): Promise<number> {
  const now = deps.clock();
  const claimed = await deps.db.transaction(async (tx) => {
    await releaseStuck(tx, new Date(now.getTime() - OUTBOX_CONFIG.stuckAfterMs));
    return claimDue(tx, now, deps.batchSize);
  });
  for (const row of claimed) {
    await sendClaimed(deps, row);
  }
  return claimed.length;
}

/**
 * Deletes `sent` rows older than 7 days (by `sent_at`) and `failed` rows older than 30 days (by `created_at`),
 * in chunks of `chunkSize` rows.
 */
export async function purgeOutbox(db: DbOrTx, now: Date, chunkSize = PURGE_CHUNK_SIZE): Promise<number> {
  const sentBefore = new Date(now.getTime() - OUTBOX_CONFIG.sentRetentionMs);
  const failedBefore = new Date(now.getTime() - OUTBOX_CONFIG.failedRetentionMs);
  const sent = await deleteInChunks(limit => deleteSentBefore(db, sentBefore, limit), chunkSize);
  const failed = await deleteInChunks(limit => deleteFailedBefore(db, failedBefore, limit), chunkSize);
  return sent + failed;
}
