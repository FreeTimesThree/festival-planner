// Members of an event: list, add by address, change the manager role, end a membership.
// Every write locks the event row first (as the other event writes), so member changes of one event run one
// after the other; then `assertEventWritable` (archived events refuse). Callers (routes) check that the actor
// is a manager of the event; errors carry no address or name.
import { countAssignmentsByPerson, removeAllForPerson } from '#modules/assignments';
import type { Database } from '../../../database';
import { ensurePeople } from '#modules/identity';
import type { AddMemberResult, MemberRole } from '#shared/domain';
import { ADD_MEMBER_RESULT } from '#shared/domain';
import { assertEventWritable, loadEventForUpdate } from '../event';
import { queueInvitations } from './invitations';
import type { InvitationDeps } from './invitations';
import { requireMember } from './require-member';
import {
  applyAdd,
  applyRoleChange,
  assertRemovable,
  normalizeAddressList,
  type MemberFlags,
} from '../entities/members';
import {
  deleteMembership,
  insertMemberships,
  selectMemberFlags,
  selectMembers,
  updateManagerFlag,
  type MemberRow,
} from '../outbound/members';

interface Deps { db: Database }

export interface Member extends MemberRow {
  /** Number of sign-ups of the member in this event. */
  assignmentCount: number
}

export interface AddMembersEntry {
  address: string
  personId: string
  result: AddMemberResult
}

/** The members of the event with their sign-up count and invitation state (two queries, independent of the member count). */
export async function listMembers(deps: Deps, eventId: string): Promise<Member[]> {
  const [rows, counts] = await Promise.all([
    selectMembers(deps.db, eventId),
    countAssignmentsByPerson(deps.db, eventId),
  ]);
  return rows.map(r => ({ ...r, assignmentCount: counts.get(r.personId) ?? 0 }));
}

/**
 * Adds the addresses with the given role, in one transaction. The raw entries are normalised and
 * de-duplicated; one invalid entry (`InvalidAddressError`) or more than `MAX_MEMBERS_PER_REQUEST` distinct
 * addresses (`TooManyMembersError`) refuse the whole call before anything is written. Missing person rows are
 * created. Never creates assignments. In an `ongoing` event every newly added non-owner without an invitation
 * gets one queued in the same transaction (see `queueInvitations`); promotions and known people queue nothing. Returns one entry per distinct address, in input order.
 */
export async function addMembers(
  deps: InvitationDeps,
  input: { eventId: string, addresses: readonly string[], role: MemberRole },
): Promise<AddMembersEntry[]> {
  const addresses = normalizeAddressList(input.addresses);
  return deps.db.transaction(async (tx) => {
    const event = await loadEventForUpdate(tx, input.eventId);
    assertEventWritable(event);
    if (addresses.length === 0) {
      return [];
    }

    const ids = await ensurePeople(tx, addresses);
    const personIdOf = (address: string) => {
      const id = ids.get(address);
      if (!id) {
        throw new Error('addMembers: person row missing after ensurePeople');
      }
      return id;
    };
    const current = await selectMemberFlags(tx, input.eventId, [...ids.values()]);

    const entries: AddMembersEntry[] = [];
    const inserts: { personId: string, isManager: boolean }[] = [];
    const promotions: string[] = [];
    for (const address of addresses) {
      const personId = personIdOf(address);
      const { result, flags } = applyAdd(current.get(personId) ?? null, input.role);
      if (result === ADD_MEMBER_RESULT.ADDED) {
        inserts.push({ personId, isManager: flags.isManager });
      }
      if (result === ADD_MEMBER_RESULT.PROMOTED) {
        promotions.push(personId);
      }
      entries.push({ address, personId, result });
    }
    await insertMemberships(tx, input.eventId, inserts);
    await updateManagerFlag(tx, input.eventId, promotions, true);
    await queueInvitations(tx, deps, event, inserts.map(i => i.personId));
    return entries;
  });
}

/** Helper to manager or manager to helper (also one's own role); the owner cannot be changed. */
export async function setMemberRole(
  deps: Deps,
  input: { eventId: string, personId: string, role: MemberRole },
): Promise<MemberFlags> {
  return deps.db.transaction(async (tx) => {
    assertEventWritable(await loadEventForUpdate(tx, input.eventId));
    const current = await requireMember(tx, input.eventId, input.personId);
    const flags = applyRoleChange(current, input.role);
    await updateManagerFlag(tx, input.eventId, [input.personId], flags.isManager);
    return flags;
  });
}

/**
 * Ends the membership of a helper: first removes all their sign-ups in this event (one log row each, the
 * actor as author), then the membership, in one transaction. The owner is protected, a manager must first be
 * set back to helper. The person row stays.
 */
export async function removeMember(
  deps: Deps,
  input: { eventId: string, personId: string, actorId: string },
): Promise<{ removedAssignments: number }> {
  return deps.db.transaction(async (tx) => {
    assertEventWritable(await loadEventForUpdate(tx, input.eventId));
    assertRemovable(await requireMember(tx, input.eventId, input.personId));
    const removedAssignments = await removeAllForPerson(tx, input.eventId, input.personId, input.actorId);
    await deleteMembership(tx, input.eventId, input.personId);
    return { removedAssignments };
  });
}
