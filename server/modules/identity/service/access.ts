import type { DbOrTx } from '../../../database';
import { parseOrThrow } from '#shared/errors';
import { addressSchema, normalizeAddress } from '#shared/schemas';
import {
  deleteCodesExpiredBefore, deleteOwnerAllowlist, deleteSessionsIdleSince, findMembership, insertOwnerAllowlist,
  insertPlatformAdmin, listOwnerAllowlistEmails, ownerAllowlistHasPerson, platformAdminExists,
} from '../outbound';
import type { IdentityDeps } from './deps';

type DbDeps = Pick<IdentityDeps, 'db'>;

export const listOwnerAllowlist = (deps: DbDeps): Promise<string[]> => listOwnerAllowlistEmails(deps.db);

/** Whether the person's address is on the owner allowlist (may create events). Takes the database or a transaction. */
export const isOwnerAllowlisted = (tx: DbOrTx, personId: string): Promise<boolean> => ownerAllowlistHasPerson(tx, personId);

/** Idempotent; an invalid address throws `ValidationError`. Returns the stored (lower-case) address. */
export async function addOwnerAllowlist(deps: DbDeps, input: { email: string }): Promise<string> {
  const email = parseOrThrow(addressSchema, input.email);
  await insertOwnerAllowlist(deps.db, email);
  return email;
}

/** Idempotent; true if a row was removed. Persons and sessions stay untouched. */
export async function removeOwnerAllowlist(deps: DbDeps, input: { email: string }): Promise<boolean> {
  const email = normalizeAddress(input.email);
  return email ? deleteOwnerAllowlist(deps.db, email) : false;
}

export async function isPlatformAdmin(deps: DbDeps, email: string): Promise<boolean> {
  const normalized = normalizeAddress(email);
  return normalized ? platformAdminExists(deps.db, normalized) : false;
}

/** Idempotent; an invalid address throws `ValidationError`. Returns the stored (lower-case) address. */
export async function addPlatformAdmin(deps: DbDeps, input: { email: string }): Promise<string> {
  const email = parseOrThrow(addressSchema, input.email);
  await insertPlatformAdmin(deps.db, email);
  return email;
}

/** Membership flags of the person in the event, or null when not a member. */
export function resolveEventAccess(
  deps: DbDeps,
  input: { personId: string, eventId: string },
): Promise<{ isManager: boolean, isOwner: boolean } | null> {
  return findMembership(deps.db, input.eventId, input.personId);
}

/** Deletes login codes expired longer than `codeRetentionMs` and sessions idle for `sessionTtlMs` or more. */
export async function purgeExpired(deps: Pick<IdentityDeps, 'db' | 'clock' | 'limits'>): Promise<{ codes: number, sessions: number }> {
  const now = deps.clock().getTime();
  const codes = await deleteCodesExpiredBefore(deps.db, new Date(now - deps.limits.codeRetentionMs));
  const sessions = await deleteSessionsIdleSince(deps.db, new Date(now - deps.limits.sessionTtlMs));
  return { codes, sessions };
}
