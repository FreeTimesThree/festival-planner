import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { loginCode, ownerAllowlist, person, platformAdmin } from '../../../database/schema';
import type { Locale } from '#shared/domain/locale';

export interface KnownAddress { known: boolean, locale: Locale | null }

/** One query: is there a person, an owner-allowlist row or a platform admin for this (normalised) address? */
export async function findKnownAddress(tx: DbOrTx, address: string): Promise<KnownAddress> {
  const result = await tx.execute<{ known: boolean, locale: Locale | null }>(sql`select (
      exists (select 1 from ${person} where ${person.email} = ${address})
      or exists (select 1 from ${ownerAllowlist} where ${ownerAllowlist.email} = ${address})
      or exists (select 1 from ${platformAdmin} where ${platformAdmin.email} = ${address})
    ) as known,
    (select ${person.locale} from ${person} where ${person.email} = ${address}) as locale`);
  const row = result.rows[0];
  return { known: row?.known ?? false, locale: row?.locale ?? null };
}

/**
 * Serialises everything that creates codes for the address, across connections and processes;
 * released at the end of the transaction. Collisions of `hashtext` only cost a little parallelism.
 */
export async function lockAddress(tx: DbOrTx, address: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${address}))`);
}

/** True when the address has an open code (not consumed, invalidated or expired) created at or after `since`. */
export async function hasOpenCodeCreatedSince(tx: DbOrTx, address: string, now: Date, since: Date): Promise<boolean> {
  const rows = await tx.select({ id: loginCode.id }).from(loginCode).where(and(
    eq(loginCode.address, address),
    isNull(loginCode.consumedAt),
    isNull(loginCode.invalidatedAt),
    gt(loginCode.expiresAt, now),
    gt(loginCode.createdAt, since),
  )).limit(1);
  return rows.length > 0;
}

/** Marks all open (not consumed, not invalidated) codes of the address as invalidated. */
export async function invalidateOpenCodes(tx: DbOrTx, address: string, now: Date): Promise<void> {
  await tx.update(loginCode).set({ invalidatedAt: now }).where(and(
    eq(loginCode.address, address),
    isNull(loginCode.consumedAt),
    isNull(loginCode.invalidatedAt),
  ));
}

/** Inserts a code row; returns false when `(address, code_hash)` already exists (the caller draws again). */
export async function insertLoginCode(
  tx: DbOrTx,
  row: { address: string, codeHash: string, expiresAt: Date, createdAt: Date },
): Promise<boolean> {
  const inserted = await tx.insert(loginCode).values(row).onConflictDoNothing().returning({ id: loginCode.id });
  return inserted.length > 0;
}

export type LockedCode = Pick<typeof loginCode.$inferSelect, 'id' | 'codeHash' | 'expiresAt' | 'attempts'>;

/**
 * Locks (`FOR UPDATE`) the newest code of the address that is neither consumed nor invalidated.
 * The row lock serialises parallel attempts on the same code; older codes are never returned.
 */
export async function lockNewestOpenCode(tx: DbOrTx, address: string): Promise<LockedCode | null> {
  const [row] = await tx
    .select({ id: loginCode.id, codeHash: loginCode.codeHash, expiresAt: loginCode.expiresAt, attempts: loginCode.attempts })
    .from(loginCode)
    .where(and(eq(loginCode.address, address), isNull(loginCode.consumedAt), isNull(loginCode.invalidatedAt)))
    .orderBy(desc(loginCode.createdAt))
    .limit(1)
    .for('update');
  return row ?? null;
}

/** Returns the attempts after the increment. */
export async function incrementAttempts(tx: DbOrTx, id: string): Promise<number> {
  const [row] = await tx.update(loginCode).set({ attempts: sql`${loginCode.attempts} + 1` }).where(eq(loginCode.id, id))
    .returning({ attempts: loginCode.attempts });
  return row!.attempts;
}

export async function consumeCode(tx: DbOrTx, id: string, now: Date): Promise<void> {
  await tx.update(loginCode).set({ consumedAt: now }).where(eq(loginCode.id, id));
}

/** Deletes login codes whose `expires_at` is before `cutoff`; returns the count. */
export async function deleteCodesExpiredBefore(tx: DbOrTx, cutoff: Date): Promise<number> {
  const rows = await tx.delete(loginCode).where(lt(loginCode.expiresAt, cutoff)).returning({ id: loginCode.id });
  return rows.length;
}
