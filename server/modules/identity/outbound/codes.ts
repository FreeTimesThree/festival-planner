import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../database'
import { loginCode, ownerAllowlist, person, platformAdmin } from '../../../database/schema'
import type { Locale } from '#shared/domain/locale'

export interface KnownAddress { known: boolean, locale: Locale | null }

/** One query: is there a person, an owner-allowlist row or a platform admin for this (normalised) address? */
export async function findKnownAddress(tx: DbOrTx, address: string): Promise<KnownAddress> {
  const result = await tx.execute<{ known: boolean, locale: Locale | null }>(sql`select (
      exists (select 1 from ${person} where ${person.email} = ${address})
      or exists (select 1 from ${ownerAllowlist} where ${ownerAllowlist.email} = ${address})
      or exists (select 1 from ${platformAdmin} where ${platformAdmin.email} = ${address})
    ) as known,
    (select ${person.locale} from ${person} where ${person.email} = ${address}) as locale`)
  const row = result.rows[0]
  return { known: row?.known ?? false, locale: row?.locale ?? null }
}

/** Marks all open (not consumed, not invalidated) codes of the address as invalidated. */
export async function invalidateOpenCodes(tx: DbOrTx, address: string, now: Date): Promise<void> {
  await tx.update(loginCode).set({ invalidatedAt: now }).where(and(
    eq(loginCode.address, address),
    isNull(loginCode.consumedAt),
    isNull(loginCode.invalidatedAt),
  ))
}

/** Inserts a code row; returns false when `(address, code_hash)` already exists (the caller draws again). */
export async function insertLoginCode(
  tx: DbOrTx,
  row: { address: string, codeHash: string, expiresAt: Date, createdAt: Date },
): Promise<boolean> {
  const inserted = await tx.insert(loginCode).values(row).onConflictDoNothing().returning({ id: loginCode.id })
  return inserted.length > 0
}
