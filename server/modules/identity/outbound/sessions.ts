import { eq, lte, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { ownerAllowlist, person, platformAdmin, session } from '../../../database/schema';

export interface SessionPerson { id: string, email: string, name: string | null }

/**
 * Person id for the address. Without a person, one is created (`name` null) only if the address is
 * allowlisted or a platform admin; otherwise null. `ON CONFLICT DO NOTHING` plus a select instead of
 * catching a unique violation, which would abort the surrounding transaction.
 */
export async function findOrCreateEligiblePerson(tx: DbOrTx, address: string): Promise<string | null> {
  const existing = await tx.select({ id: person.id }).from(person).where(eq(person.email, address));
  if (existing[0]) {
    return existing[0].id;
  }

  const result = await tx.execute<{ eligible: boolean }>(sql`select (
      exists (select 1 from ${ownerAllowlist} where ${ownerAllowlist.email} = ${address})
      or exists (select 1 from ${platformAdmin} where ${platformAdmin.email} = ${address})
    ) as eligible`);
  if (!result.rows[0]?.eligible) {
    return null;
  }

  await tx.insert(person).values({ email: address }).onConflictDoNothing({ target: person.email });
  const [row] = await tx.select({ id: person.id }).from(person).where(eq(person.email, address));
  return row?.id ?? null;
}

export async function insertSession(
  tx: DbOrTx,
  row: { personId: string, tokenHash: string, now: Date },
): Promise<string> {
  const [inserted] = await tx.insert(session).values({
    personId: row.personId,
    tokenHash: row.tokenHash,
    createdAt: row.now,
    lastActiveAt: row.now,
  }).returning({ id: session.id });
  return inserted!.id;
}

export async function findSessionByTokenHash(
  tx: DbOrTx,
  tokenHash: string,
): Promise<{ sessionId: string, createdAt: Date, lastActiveAt: Date, person: SessionPerson } | null> {
  const [row] = await tx
    .select({
      sessionId: session.id,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
      person: { id: person.id, email: person.email, name: person.name },
    })
    .from(session)
    .innerJoin(person, eq(person.id, session.personId))
    .where(eq(session.tokenHash, tokenHash));
  return row ?? null;
}

export async function touchSession(tx: DbOrTx, sessionId: string, now: Date): Promise<void> {
  await tx.update(session).set({ lastActiveAt: now }).where(eq(session.id, sessionId));
}

export async function deleteSessionById(tx: DbOrTx, sessionId: string): Promise<void> {
  await tx.delete(session).where(eq(session.id, sessionId));
}

export async function deleteSessionByTokenHash(tx: DbOrTx, tokenHash: string): Promise<void> {
  await tx.delete(session).where(eq(session.tokenHash, tokenHash));
}

/** Deletes sessions whose `last_active_at` is at or before `cutoff`; returns the count. */
export async function deleteSessionsIdleSince(tx: DbOrTx, cutoff: Date): Promise<number> {
  const rows = await tx.delete(session).where(lte(session.lastActiveAt, cutoff)).returning({ id: session.id });
  return rows.length;
}
