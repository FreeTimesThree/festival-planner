import { and, asc, eq, inArray, lt, lte } from 'drizzle-orm';
import type { DbOrTx, Tx } from '../../../database';
import { mailOutbox } from '../../../database/schema';
import { MAIL_OUTBOX_STATUS } from '#shared/domain/mail-outbox-status';

export type MailOutboxRow = typeof mailOutbox.$inferSelect;

export async function insertOutboxRow(tx: DbOrTx, row: typeof mailOutbox.$inferInsert): Promise<string> {
  const [inserted] = await tx.insert(mailOutbox).values(row).returning({ id: mailOutbox.id });
  return inserted!.id;
}

/** Claimed rows of `sending` older than `before` become `queued` again; returns how many. */
export async function releaseStuck(tx: DbOrTx, before: Date): Promise<number> {
  const rows = await tx.update(mailOutbox)
    .set({ status: MAIL_OUTBOX_STATUS.QUEUED, claimedAt: null })
    .where(and(eq(mailOutbox.status, MAIL_OUTBOX_STATUS.SENDING), lt(mailOutbox.claimedAt, before)))
    .returning({ id: mailOutbox.id });
  return rows.length;
}

/** Locks due rows without waiting for rows other workers hold, oldest `next_attempt_at` first, and marks them `sending`. */
export async function claimDue(tx: DbOrTx, now: Date, limit: number): Promise<MailOutboxRow[]> {
  const due = await tx.select({ id: mailOutbox.id }).from(mailOutbox)
    .where(and(eq(mailOutbox.status, MAIL_OUTBOX_STATUS.QUEUED), lte(mailOutbox.nextAttemptAt, now)))
    .orderBy(asc(mailOutbox.nextAttemptAt), asc(mailOutbox.id))
    .limit(limit)
    .for('update', { skipLocked: true });
  if (due.length === 0) {
    return [];
  }
  const rows = await tx.update(mailOutbox)
    .set({ status: MAIL_OUTBOX_STATUS.SENDING, claimedAt: now })
    .where(inArray(mailOutbox.id, due.map(r => r.id)))
    .returning();
  return rows.sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime());
}

/** Updates a row that is still `sending`; returns it, or undefined if it was released meanwhile. */
export async function finishClaim(
  tx: Tx,
  id: string,
  set: Partial<typeof mailOutbox.$inferInsert>,
): Promise<MailOutboxRow | undefined> {
  const [row] = await tx.update(mailOutbox).set(set)
    .where(and(eq(mailOutbox.id, id), eq(mailOutbox.status, MAIL_OUTBOX_STATUS.SENDING)))
    .returning();
  return row;
}

/** Deletes at most `limit` old `sent` rows; returns how many. */
export async function deleteSentBefore(db: DbOrTx, before: Date, limit: number): Promise<number> {
  const old = db.select({ id: mailOutbox.id }).from(mailOutbox)
    .where(and(eq(mailOutbox.status, MAIL_OUTBOX_STATUS.SENT), lt(mailOutbox.sentAt, before)))
    .limit(limit);
  const r = await db.delete(mailOutbox).where(inArray(mailOutbox.id, old));
  return r.rowCount ?? 0;
}

/** Deletes at most `limit` old `failed` rows; returns how many. */
export async function deleteFailedBefore(db: DbOrTx, before: Date, limit: number): Promise<number> {
  const old = db.select({ id: mailOutbox.id }).from(mailOutbox)
    .where(and(eq(mailOutbox.status, MAIL_OUTBOX_STATUS.FAILED), lt(mailOutbox.createdAt, before)))
    .limit(limit);
  const r = await db.delete(mailOutbox).where(inArray(mailOutbox.id, old));
  return r.rowCount ?? 0;
}
