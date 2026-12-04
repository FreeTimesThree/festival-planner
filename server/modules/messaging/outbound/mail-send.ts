import { and, asc, count, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { mailSend } from '../../../database/schema';
import type { MailSendOutcome } from '#shared/domain/mail-send-outcome';
import type { MailPriority } from '../entities';

/** First key of the two-key advisory lock; keeps provider locks apart from other advisory locks. */
const PROVIDER_LOCK_SPACE = 0x6d61696c; // 'mail'

/** Serialises budget checks of one provider across connections and processes, until the end of `tx`. */
export async function lockProvider(tx: DbOrTx, provider: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${PROVIDER_LOCK_SPACE}::int, hashtext(${provider}))`);
}

/** Count of attempts per window start (`attempted_at > since`), in the order of `starts`. */
export async function countAttemptsSince(tx: DbOrTx, provider: string, starts: Date[]): Promise<number[]> {
  if (starts.length === 0) {
    return [];
  }
  const earliestStart = starts.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
  const columns = starts.map((s, i) =>
    sql`count(*) filter (where ${mailSend.attemptedAt} > ${s.toISOString()}::timestamptz)::int as ${sql.raw(`c${i}`)}`);
  const result = await tx.execute<Record<string, number>>(sql`select ${sql.join(columns, sql`, `)}
    from ${mailSend}
    where ${mailSend.provider} = ${provider} and ${mailSend.attemptedAt} > ${earliestStart.toISOString()}::timestamptz`);
  const row = result.rows[0] ?? {};
  return starts.map((_s, i) => Number(row[`c${i}`] ?? 0));
}

/** Time of the counted attempt at `offset` (oldest first) after `since`, or null. */
export async function attemptAtOffset(tx: DbOrTx, provider: string, since: Date, offset: number): Promise<Date | null> {
  const rows = await tx.select({ at: mailSend.attemptedAt }).from(mailSend)
    .where(and(eq(mailSend.provider, provider), gt(mailSend.attemptedAt, since)))
    .orderBy(asc(mailSend.attemptedAt))
    .offset(offset)
    .limit(1);
  return rows[0]?.at ?? null;
}

export async function insertAttempt(
  tx: DbOrTx,
  row: { provider: string, priority: MailPriority, attemptedAt: Date, outcome: MailSendOutcome },
): Promise<string> {
  const [inserted] = await tx.insert(mailSend).values(row).returning({ id: mailSend.id });
  return inserted!.id;
}

export async function setAttemptOutcome(db: DbOrTx, id: string, outcome: MailSendOutcome): Promise<void> {
  await db.update(mailSend).set({ outcome }).where(eq(mailSend.id, id));
}

/** Deletes at most `limit` attempts older than `before`; returns the number of rows deleted. */
export async function deleteAttemptsBefore(db: DbOrTx, before: Date, limit: number): Promise<number> {
  const old = db.select({ id: mailSend.id }).from(mailSend).where(lt(mailSend.attemptedAt, before)).limit(limit);
  const result = await db.delete(mailSend).where(inArray(mailSend.id, old));
  return result.rowCount ?? 0;
}

/** Attempts of one priority over all providers after `since` (`attempted_at > since`). */
export async function countAttemptsByPriority(db: DbOrTx, priority: MailPriority, since: Date): Promise<number> {
  const [row] = await db.select({ n: count() }).from(mailSend)
    .where(and(eq(mailSend.priority, priority), gt(mailSend.attemptedAt, since)));
  return Number(row?.n ?? 0);
}
