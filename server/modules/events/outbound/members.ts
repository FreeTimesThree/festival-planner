// Membership queries of the events module. Every function receives the caller's transaction (or db).
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { eventInvitation, membership, person } from '../../../database/schema';
import type { InvitationState } from '#shared/domain/invitation-state';
import type { MemberFlags } from '../entities/members';

export interface MemberRow extends MemberFlags {
  personId: string
  name: string | null
  address: string
  /** State of the invitation of this person in the event; null when there is none (concept, owner). */
  invitationState: InvitationState | null
}

/** Members of one event with their address, name and invitation state; owner first, then managers, then helpers, by address. */
export async function selectMembers(tx: DbOrTx, eventId: string): Promise<MemberRow[]> {
  return tx.select({
    personId: membership.personId,
    name: person.name,
    address: person.email,
    isManager: membership.isManager,
    isOwner: membership.isOwner,
    invitationState: eventInvitation.state,
  })
    .from(membership)
    .innerJoin(person, eq(person.id, membership.personId))
    .leftJoin(eventInvitation, and(eq(eventInvitation.eventId, membership.eventId), eq(eventInvitation.personId, membership.personId)))
    .where(eq(membership.eventId, eventId))
    .orderBy(sql`${membership.isOwner} desc`, sql`${membership.isManager} desc`, sql`${person.email} collate "C"`, asc(person.id));
}

export async function selectMember(tx: DbOrTx, eventId: string, personId: string): Promise<MemberFlags | null> {
  const [row] = await tx.select({ isManager: membership.isManager, isOwner: membership.isOwner })
    .from(membership)
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)));
  return row ?? null;
}

/** The memberships of the given people in the event (people without one are missing). */
export async function selectMemberFlags(tx: DbOrTx, eventId: string, personIds: readonly string[]): Promise<Map<string, MemberFlags>> {
  if (personIds.length === 0) {
    return new Map();
  }
  const rows = await tx.select({ personId: membership.personId, isManager: membership.isManager, isOwner: membership.isOwner })
    .from(membership)
    .where(and(eq(membership.eventId, eventId), inArray(membership.personId, [...personIds])));
  return new Map(rows.map(r => [r.personId, { isManager: r.isManager, isOwner: r.isOwner }]));
}

/** Inserts the memberships; existing ones stay untouched (`ON CONFLICT DO NOTHING`). */
export async function insertMemberships(
  tx: DbOrTx,
  eventId: string,
  rows: readonly { personId: string, isManager: boolean }[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await tx.insert(membership)
    .values(rows.map(r => ({ eventId, personId: r.personId, isManager: r.isManager, isOwner: false })))
    .onConflictDoNothing();
}

/** Sets the manager flag of non-owner memberships. */
export async function updateManagerFlag(tx: DbOrTx, eventId: string, personIds: readonly string[], isManager: boolean): Promise<void> {
  if (personIds.length === 0) {
    return;
  }
  await tx.update(membership)
    .set({ isManager })
    .where(and(eq(membership.eventId, eventId), inArray(membership.personId, [...personIds]), eq(membership.isOwner, false)));
}

/** Returns true when a membership was deleted. */
export async function deleteMembership(tx: DbOrTx, eventId: string, personId: string): Promise<boolean> {
  const rows = await tx.delete(membership)
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)))
    .returning({ personId: membership.personId });
  return rows.length > 0;
}
