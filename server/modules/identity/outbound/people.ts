import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Locale } from '#shared/domain/locale';
import type { DbOrTx } from '../../../database';
import { membership, ownerAllowlist, person, platformAdmin } from '../../../database/schema';

export interface PersonRow { id: string, email: string, name: string | null, locale: Locale | null }

const personColumns = { id: person.id, email: person.email, name: person.name, locale: person.locale };

export async function findPersonById(tx: DbOrTx, id: string): Promise<PersonRow | null> {
  const [row] = await tx.select(personColumns).from(person).where(eq(person.id, id));
  return row ?? null;
}

export async function updatePerson(
  tx: DbOrTx,
  id: string,
  values: { name: string } | { locale: Locale },
): Promise<PersonRow | null> {
  const [row] = await tx.update(person).set(values).where(eq(person.id, id)).returning(personColumns);
  return row ?? null;
}

export async function listOwnerAllowlistEmails(tx: DbOrTx): Promise<string[]> {
  const rows = await tx.select({ email: ownerAllowlist.email }).from(ownerAllowlist).orderBy(sql`${ownerAllowlist.email} collate "C"`);
  return rows.map(r => r.email);
}

export async function ownerAllowlistHasPerson(tx: DbOrTx, personId: string): Promise<boolean> {
  const rows = await tx.select({ email: ownerAllowlist.email }).from(ownerAllowlist)
    .innerJoin(person, eq(person.email, ownerAllowlist.email))
    .where(eq(person.id, personId))
    .limit(1);
  return rows.length > 0;
}

export async function insertOwnerAllowlist(tx: DbOrTx, email: string): Promise<void> {
  await tx.insert(ownerAllowlist).values({ email }).onConflictDoNothing();
}

export async function deleteOwnerAllowlist(tx: DbOrTx, email: string): Promise<boolean> {
  const rows = await tx.delete(ownerAllowlist).where(eq(ownerAllowlist.email, email)).returning({ email: ownerAllowlist.email });
  return rows.length > 0;
}

export async function platformAdminExists(tx: DbOrTx, email: string): Promise<boolean> {
  const rows = await tx.select({ email: platformAdmin.email }).from(platformAdmin).where(eq(platformAdmin.email, email));
  return rows.length > 0;
}

export async function insertPlatformAdmin(tx: DbOrTx, email: string): Promise<void> {
  await tx.insert(platformAdmin).values({ email }).onConflictDoNothing();
}

export async function findMembership(
  tx: DbOrTx,
  eventId: string,
  personId: string,
): Promise<{ isManager: boolean, isOwner: boolean } | null> {
  const [row] = await tx
    .select({ isManager: membership.isManager, isOwner: membership.isOwner })
    .from(membership)
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)));
  return row ?? null;
}

/**
 * Makes sure a person row exists for every address (already normalised, see `normalizeAddress` in
 * `#shared/schemas/address`) and returns address to person id. New rows get `name` null; existing rows stay
 * untouched. Creates no allowlist or admin rows. One insert with `ON CONFLICT DO NOTHING`, then one select;
 * addresses are inserted in sorted order so parallel callers do not deadlock on the unique index.
 */
export async function ensurePeople(tx: DbOrTx, addresses: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(addresses)].sort();
  const ids = new Map<string, string>();
  if (unique.length === 0) {
    return ids;
  }
  await tx.insert(person).values(unique.map(email => ({ email }))).onConflictDoNothing({ target: person.email });
  const rows = await tx.select({ id: person.id, email: person.email }).from(person).where(inArray(person.email, unique));
  for (const row of rows) {
    ids.set(row.email, row.id);
  }
  return ids;
}
