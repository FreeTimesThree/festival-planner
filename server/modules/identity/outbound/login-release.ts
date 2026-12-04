import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { loginCode, loginRelease, person } from '../../../database/schema';

/** Writes one log row; `personId` is null for a network release or an address without a person. */
export async function insertLoginRelease(tx: DbOrTx, row: { actorId: string, personId: string | null, releasedAt: Date }): Promise<void> {
  await tx.insert(loginRelease).values(row);
}

export async function findPersonIdByEmail(tx: DbOrTx, email: string): Promise<string | null> {
  const [row] = await tx.select({ id: person.id }).from(person).where(eq(person.email, email));
  return row?.id ?? null;
}

/** Attempts of the newest open code (not consumed, invalidated or expired) of the address; null if there is none. Read only, no lock. */
export async function findOpenCodeAttempts(tx: DbOrTx, address: string, now: Date): Promise<number | null> {
  const [row] = await tx.select({ attempts: loginCode.attempts }).from(loginCode).where(and(
    eq(loginCode.address, address),
    isNull(loginCode.consumedAt),
    isNull(loginCode.invalidatedAt),
    gt(loginCode.expiresAt, now),
  )).orderBy(desc(loginCode.createdAt)).limit(1);
  return row?.attempts ?? null;
}

/** `findOpenCodeAttempts` for many addresses in one query; addresses without an open code are missing from the map. */
export async function findOpenCodeAttemptsFor(tx: DbOrTx, addresses: readonly string[], now: Date): Promise<Map<string, number>> {
  if (addresses.length === 0) {
    return new Map();
  }
  const rows = await tx.selectDistinctOn([loginCode.address], { address: loginCode.address, attempts: loginCode.attempts })
    .from(loginCode)
    .where(and(
      inArray(loginCode.address, [...addresses]),
      isNull(loginCode.consumedAt),
      isNull(loginCode.invalidatedAt),
      gt(loginCode.expiresAt, now),
    ))
    .orderBy(loginCode.address, desc(loginCode.createdAt));
  return new Map(rows.map(r => [r.address, r.attempts]));
}
