// Shared steps of the assignment use cases (helper paths here, manager paths reuse them).
// Internal to the module: not re-exported from index.ts.
//
// Row locks, in this order:
// 1. `requireShift`: every shift the change touches, `FOR KEY SHARE` (blocks time/capacity changes and deletes
//    of the shifts module until commit; see the deadlock reasoning there).
// 2. `lockForChange`: the person row `FOR UPDATE`, then the touched shift rows `FOR NO KEY UPDATE` in ascending
//    id order (capacity: sign-ups on one shift serialize).
// 3. `assertNoOverlap`: the person's other shifts `FOR KEY SHARE` (their times stay valid until commit).
import type { Database, Tx } from '../../../database';
import { loadEventForKeyShare, type Event } from '#modules/events';
import { EVENT_STATUS } from '#shared/domain';
import type { AssignmentAction } from '#shared/domain';
import {
  EventNotOngoingError,
  helperMayChange,
  isFull,
  isManager,
  NameRequiredError,
  NotManagerError,
  NotMemberError,
  OverlapError,
  ShiftFullError,
  ShiftNotFoundError,
  ShiftStartedError,
} from '../entities';
import {
  countForShift,
  deleteAssignment,
  findAssignmentOfPersonInShift,
  findOverlappingAssignments,
  getMembership,
  getShift,
  insertAssignment,
  insertLog,
  lockPerson,
  lockShifts,
  personHasName,
  updateAssignmentShift,
  type AssignmentRow,
  type MembershipRow,
  type ShiftRow,
} from '../outbound';

/** Dependencies of every service function; the clock is injectable for tests. */
export interface ServiceDeps {
  db: Database
  clock: () => Date
}

/** Fill status of one touched shift after the change ("2/3"). */
export interface ShiftCount {
  shiftId: string
  capacity: number
  countAfter: number
}

export interface AssignmentResult {
  /** The assignment after the change; for a withdrawal or removal the deleted row. */
  assignment: AssignmentRow
  /** Every touched shift (target and, for a move, the shift left), ascending id. */
  changes: ShiftCount[]
}

// Step 1. The event row is locked `FOR KEY SHARE` first (before the person lock of step 4): the log insert needs that
// lock anyway, and `removeMember` holds the event row `FOR UPDATE` while it waits for the person lock.
export async function loadOngoingEvent(tx: Tx, eventId: string): Promise<Event> {
  const event = await loadEventForKeyShare(tx, eventId);
  if (event.status !== EVENT_STATUS.ONGOING) {
    throw new EventNotOngoingError(event.status);
  }
  return event;
}

// Step 2
export async function requireMembership(tx: Tx, eventId: string, personId: string): Promise<MembershipRow> {
  const membership = await getMembership(tx, eventId, personId);
  if (!membership) {
    throw new NotMemberError();
  }
  return membership;
}

/** Self sign-up rule: the person needs a display name. */
export async function requireName(tx: Tx, personId: string): Promise<void> {
  if (!(await personHasName(tx, personId))) {
    throw new NameRequiredError();
  }
}

/** Manager rule: the actor's own membership is loaded here; it must carry the manager or owner flag. */
export async function requireManager(tx: Tx, eventId: string, actorId: string): Promise<MembershipRow> {
  const membership = await getMembership(tx, eventId, actorId);
  if (!membership || !isManager(membership)) {
    throw new NotManagerError();
  }
  return membership;
}

// Step 3
/**
 * Reads the shift under `FOR KEY SHARE`, so its times and capacity stay valid until commit: `updateShift` and
 * `deleteShift` lock the shift `FOR UPDATE` and wait for us (or we wait for them and then see the committed
 * row). Without it a concurrent time change could slip between our overlap check and our write.
 * Key share, not share: the same row is locked `FOR NO KEY UPDATE` later, and two sign-ups holding `FOR SHARE`
 * on one shift would deadlock on that upgrade; key share does not conflict with no-key-update.
 *
 * Deadlock reasoning: a key-share lock conflicts only with `FOR UPDATE`, which only the shifts module takes,
 * on one shift row, holding no other row lock while waiting and waiting for nothing once it holds it (its
 * conflict check and count are plain reads; the update changes no key column). So waits for a key-share lock
 * always end. Among assignment paths, the person lock is the first exclusive lock, and the `FOR NO KEY UPDATE`
 * shift locks follow in ascending id: a path waiting for a person holds no exclusive lock, a path waiting for
 * shift s holds only its person and shifts below s. Hence no cycle.
 */
export async function requireShift(tx: Tx, eventId: string, shiftId: string): Promise<ShiftRow> {
  const shift = await getShift(tx, eventId, shiftId, { lock: 'key share' });
  if (!shift) {
    throw new ShiftNotFoundError(shiftId);
  }
  return shift;
}

/** Helper rule: changes only strictly before the shift start. */
export function assertHelperMayChange(now: Date, shift: Pick<ShiftRow, 'startsAt'>): void {
  if (!helperMayChange(now, shift.startsAt)) {
    throw new ShiftStartedError(shift.startsAt);
  }
}

export interface LockedContext {
  /** The touched shift rows, locked `FOR NO KEY UPDATE`, ascending id. */
  locked: ShiftRow[]
  /** The person's assignment in the given touched shift, read under the person lock (stable until commit). */
  existingIn: (shiftId: string) => AssignmentRow | null
  /** The locked row of a touched shift. */
  shift: (shiftId: string) => ShiftRow
}

/**
 * Step 4: locks the person, then the touched shifts in ascending id, and reads the person's assignments in
 * them. Every path that changes the assignments of a person holds that person's lock, so they cannot change
 * until commit. The membership is read again under the person lock: ending a membership (events module,
 * `removeMember`) takes the same lock before it deletes the sign-ups and the membership, so a change that
 * waited for it sees the membership gone and no sign-up of a non-member can remain.
 */
export async function lockForChange(
  tx: Tx,
  input: { eventId: string, personId: string, shiftIds: string[] },
): Promise<LockedContext> {
  await lockPerson(tx, input.personId);
  await requireMembership(tx, input.eventId, input.personId);
  const locked = await lockShifts(tx, input.eventId, input.shiftIds);
  const existing = new Map<string, AssignmentRow | null>();
  for (const shiftId of new Set(input.shiftIds)) {
    existing.set(shiftId, await findAssignmentOfPersonInShift(tx, input.eventId, input.personId, shiftId));
  }
  return {
    locked,
    existingIn: shiftId => existing.get(shiftId) ?? null,
    shift: (shiftId) => {
      const row = locked.find(s => s.id === shiftId);
      if (!row) {
        // cannot happen while `requireShift` holds its key-share lock; kept as a guard
        throw new ShiftNotFoundError(shiftId);
      }
      return row;
    },
  };
}

// Step 5
/** Overlap with the person's other shifts; throws naming the first conflict (by start). */
export async function assertNoOverlap(
  tx: Tx,
  personId: string,
  shift: ShiftRow,
  options: { excludeShiftId?: string } = {},
): Promise<void> {
  const [first] = await findOverlappingAssignments(tx, shift.eventId, personId, shift, options);
  if (first) {
    throw new OverlapError({
      shiftId: first.shiftId,
      stationId: first.stationId,
      stationName: first.stationName,
      startsAt: first.startsAt,
      endsAt: first.endsAt,
    });
  }
}

/** Capacity is a hard maximum (helpers and managers); exact because the shift row is locked. */
export async function assertNotFull(tx: Tx, shift: ShiftRow): Promise<void> {
  const current = await countForShift(tx, shift.eventId, shift.id);
  if (isFull(shift.capacity, current)) {
    throw new ShiftFullError(shift.capacity, current);
  }
}

// Step 6: each write goes with exactly one log row; the station is copied from the shift (history).
export async function addAssignment(
  tx: Tx,
  input: { shift: ShiftRow, personId: string, action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const row = await insertAssignment(tx, { eventId: input.shift.eventId, shiftId: input.shift.id, personId: input.personId });
  await insertLog(tx, {
    eventId: row.eventId,
    shiftId: row.shiftId,
    previousShiftId: null,
    personId: row.personId,
    stationId: input.shift.stationId,
    previousStationId: null,
    action: input.action,
    authorId: input.authorId,
  });
  return row;
}

/** Withdraw from `from` and sign up for `to` in one write (the assignment keeps its id). */
export async function moveAssignment(
  tx: Tx,
  existing: AssignmentRow,
  input: { from: ShiftRow, to: ShiftRow, action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const row = await updateAssignmentShift(tx, existing.eventId, existing.id, input.to.id);
  if (!row) {
    throw new Error(`moveAssignment: assignment ${existing.id} vanished under lock`);
  }
  await insertLog(tx, {
    eventId: row.eventId,
    shiftId: input.to.id,
    previousShiftId: input.from.id,
    personId: row.personId,
    stationId: input.to.stationId,
    previousStationId: input.from.stationId,
    action: input.action,
    authorId: input.authorId,
  });
  return row;
}

export async function removeAssignment(
  tx: Tx,
  existing: AssignmentRow,
  input: { shift: ShiftRow, action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const deleted = await deleteAssignment(tx, existing.eventId, existing.id);
  if (!deleted) {
    throw new Error(`removeAssignment: assignment ${existing.id} vanished under lock`);
  }
  await insertLog(tx, {
    eventId: existing.eventId,
    shiftId: existing.shiftId,
    previousShiftId: null,
    personId: existing.personId,
    stationId: null,
    previousStationId: input.shift.stationId,
    action: input.action,
    authorId: input.authorId,
  });
  return existing;
}

// Step 7: counts after the write for every touched (locked) shift.
export async function buildChanges(tx: Tx, locked: ShiftRow[]): Promise<ShiftCount[]> {
  const changes: ShiftCount[] = [];
  for (const shift of locked) {
    changes.push({ shiftId: shift.id, capacity: shift.capacity, countAfter: await countForShift(tx, shift.eventId, shift.id) });
  }
  return changes;
}
