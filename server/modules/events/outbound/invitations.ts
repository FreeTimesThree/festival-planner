// Invitation queries of the events module. Every function receives the caller's transaction (or db).
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { eventInvitation, membership, person } from '../../../database/schema';
import type { InvitationState } from '#shared/domain/invitation-state';
import type { Locale } from '#shared/domain/locale';

export interface InviteCandidate {
  personId: string
  address: string
  locale: Locale | null
  isManager: boolean
}

/** Non-owner members without an invitation row, optionally limited to some people. */
export async function selectUninvited(tx: DbOrTx, eventId: string, personIds?: readonly string[]): Promise<InviteCandidate[]> {
  if (personIds && personIds.length === 0) {
    return [];
  }
  const rows = await tx.select({
    personId: membership.personId,
    address: person.email,
    locale: person.locale,
    isManager: membership.isManager,
  })
    .from(membership)
    .innerJoin(person, eq(person.id, membership.personId))
    .leftJoin(eventInvitation, and(eq(eventInvitation.eventId, membership.eventId), eq(eventInvitation.personId, membership.personId)))
    .where(and(
      eq(membership.eventId, eventId),
      eq(membership.isOwner, false),
      isNull(eventInvitation.personId),
      personIds ? inArray(membership.personId, [...personIds]) : undefined,
    ));
  return rows;
}

/** One member of the event as an invitation recipient. */
export async function selectMemberAsCandidate(tx: DbOrTx, eventId: string, personId: string): Promise<InviteCandidate> {
  const [row] = await tx.select({
    personId: membership.personId,
    address: person.email,
    locale: person.locale,
    isManager: membership.isManager,
  })
    .from(membership)
    .innerJoin(person, eq(person.id, membership.personId))
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)));
  if (!row) {
    throw new Error('selectMemberAsCandidate: membership missing');
  }
  return row;
}

/** Inserts `queued` invitations; returns the people that really got a new row (existing ones stay untouched). */
export async function insertInvitations(tx: DbOrTx, eventId: string, personIds: readonly string[], invitedAt: Date): Promise<string[]> {
  if (personIds.length === 0) {
    return [];
  }
  const rows = await tx.insert(eventInvitation)
    .values(personIds.map(personId => ({ eventId, personId, invitedAt, state: 'queued' as const })))
    .onConflictDoNothing()
    .returning({ personId: eventInvitation.personId });
  return rows.map(r => r.personId);
}

export async function linkOutbox(tx: DbOrTx, eventId: string, personId: string, outboxId: string): Promise<void> {
  await tx.update(eventInvitation).set({ outboxId })
    .where(and(eq(eventInvitation.eventId, eventId), eq(eventInvitation.personId, personId)));
}

export async function selectInvitedAt(tx: DbOrTx, eventId: string, personId: string): Promise<Date | null> {
  const [row] = await tx.select({ invitedAt: eventInvitation.invitedAt }).from(eventInvitation)
    .where(and(eq(eventInvitation.eventId, eventId), eq(eventInvitation.personId, personId)));
  return row?.invitedAt ?? null;
}

/** Creates or resets the invitation: `queued` again, new time, no outbox link until the new row is known. */
export async function upsertInvitationQueued(tx: DbOrTx, eventId: string, personId: string, invitedAt: Date): Promise<void> {
  await tx.insert(eventInvitation)
    .values({ eventId, personId, invitedAt, state: 'queued' })
    .onConflictDoUpdate({
      target: [eventInvitation.eventId, eventInvitation.personId],
      set: { invitedAt, state: 'queued', outboxId: null },
    });
}

/** Sets the state of the invitation that belongs to the outbox row; returns how many rows changed. */
export async function setStateByOutbox(tx: DbOrTx, outboxId: string, state: InvitationState): Promise<number> {
  const rows = await tx.update(eventInvitation).set({ state })
    .where(eq(eventInvitation.outboxId, outboxId))
    .returning({ personId: eventInvitation.personId });
  return rows.length;
}
