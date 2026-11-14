import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import type { DbOrTx } from '../../../database'
import { loginCode, loginRelease, person } from '../../../database/schema'

/** Writes one log row; `personId` is null for a network release or an address without a person. */
export async function insertLoginRelease(tx: DbOrTx, row: { actorId: string, personId: string | null, releasedAt: Date }): Promise<void> {
  await tx.insert(loginRelease).values(row)
}

export async function findPersonIdByEmail(tx: DbOrTx, email: string): Promise<string | null> {
  const [row] = await tx.select({ id: person.id }).from(person).where(eq(person.email, email))
  return row?.id ?? null
}

/** Attempts of the newest open code (not consumed, invalidated or expired) of the address; null if there is none. Read only, no lock. */
export async function findOpenCodeAttempts(tx: DbOrTx, address: string, now: Date): Promise<number | null> {
  const [row] = await tx.select({ attempts: loginCode.attempts }).from(loginCode).where(and(
    eq(loginCode.address, address),
    isNull(loginCode.consumedAt),
    isNull(loginCode.invalidatedAt),
    gt(loginCode.expiresAt, now),
  )).orderBy(desc(loginCode.createdAt)).limit(1)
  return row?.attempts ?? null
}
