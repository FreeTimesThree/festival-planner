// Manager use cases: a manager or owner changes the assignment of another member, at any time.
// Order inside the transaction: event -> actor role -> target membership -> shifts (key share) -> locks -> checks -> write + log.
// The lock is always the TARGET person's row (never the actor's): every path that changes a person's
// assignments must hold that person's lock, see `lockForChange`. Capacity is a hard maximum here too.
import type { Tx } from '../../../database';
import { ASSIGNMENT_ACTION } from '#shared/domain';
import { AlreadySignedUpError, NotSignedUpError, ShiftNotFoundError } from '../entities';
import { lockPerson, lockShifts, selectForPerson } from '../outbound';
import {
  addAssignment,
  assertNoOverlap,
  assertNotFull,
  buildChanges,
  loadOngoingEvent,
  lockForChange,
  moveAssignment,
  removeAssignment,
  requireManager,
  requireMembership,
  requireShift,
  type AssignmentResult,
  type ServiceDeps,
} from './steps';

export interface AssignPersonInput { eventId: string, shiftId: string, personId: string, actorId: string }
export interface MovePersonInput { eventId: string, fromShiftId: string, toShiftId: string, personId: string, actorId: string }
export interface RemovePersonInput { eventId: string, shiftId: string, personId: string, actorId: string }

export async function assignPerson(deps: ServiceDeps, input: AssignPersonInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId, actorId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireManager(tx, eventId, actorId);
    await requireMembership(tx, eventId, personId);
    await requireShift(tx, eventId, shiftId);

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] });
    if (ctx.existingIn(shiftId)) {
      throw new AlreadySignedUpError(shiftId);
    }
    const shift = ctx.shift(shiftId);
    await assertNoOverlap(tx, personId, shift);
    await assertNotFull(tx, shift);

    const assignment = await addAssignment(tx, { shift, personId, action: ASSIGNMENT_ACTION.ASSIGNED_BY_MANAGER, authorId: actorId });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}

/** Moves the person from one shift to another; a shift the person already holds throws `AlreadySignedUpError`. */
export async function movePerson(deps: ServiceDeps, input: MovePersonInput): Promise<AssignmentResult> {
  const { eventId, fromShiftId, toShiftId, personId, actorId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireManager(tx, eventId, actorId);
    await requireMembership(tx, eventId, personId);
    await requireShift(tx, eventId, fromShiftId);
    await requireShift(tx, eventId, toShiftId);

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [fromShiftId, toShiftId] });
    const existing = ctx.existingIn(fromShiftId);
    if (!existing) {
      throw new NotSignedUpError();
    }
    if (ctx.existingIn(toShiftId)) {
      throw new AlreadySignedUpError(toShiftId);
    }
    const from = ctx.shift(fromShiftId);
    const to = ctx.shift(toShiftId);
    await assertNoOverlap(tx, personId, to, { excludeShiftId: from.id });
    await assertNotFull(tx, to);

    const assignment = await moveAssignment(tx, existing, { from, to, action: ASSIGNMENT_ACTION.MOVED_BY_MANAGER, authorId: actorId });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}

export async function removePerson(deps: ServiceDeps, input: RemovePersonInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId, actorId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireManager(tx, eventId, actorId);
    await requireMembership(tx, eventId, personId);
    await requireShift(tx, eventId, shiftId);

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] });
    const existing = ctx.existingIn(shiftId);
    if (!existing) {
      throw new NotSignedUpError();
    }
    const assignment = await removeAssignment(tx, existing, {
      shift: ctx.shift(shiftId),
      action: ASSIGNMENT_ACTION.REMOVED_BY_MANAGER,
      authorId: actorId,
    });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}

/**
 * Removes every sign-up of the person in the event, inside the caller's transaction (used when a membership
 * ends, events module). One log row per removed sign-up with `authorId` as author. Returns the number removed.
 *
 * Locks as `lockForChange`: the person row `FOR UPDATE` first (no sign-up of the person can start or finish
 * meanwhile), then the person's shifts `FOR NO KEY UPDATE` in ascending id. The key-share step is skipped:
 * the no-key-update lock conflicts with the shifts module's `FOR UPDATE` in the same way. The sign-ups are read
 * again under the shift locks, because a shift deleted while we waited took its sign-ups along (cascade).
 * The caller checks role and event state; this function makes no business decision.
 */
export async function removeAllForPerson(tx: Tx, eventId: string, personId: string, authorId: string): Promise<number> {
  await lockPerson(tx, personId);
  const before = await selectForPerson(tx, eventId, personId);
  if (before.length === 0) {
    return 0;
  }
  const locked = await lockShifts(tx, eventId, before.map(a => a.shiftId));
  const current = await selectForPerson(tx, eventId, personId);
  for (const existing of current) {
    const shift = locked.find(s => s.id === existing.shiftId);
    if (!shift) {
      // cannot happen: new sign-ups need the person lock we hold; kept as a guard
      throw new ShiftNotFoundError(existing.shiftId);
    }
    await removeAssignment(tx, existing, { shift, action: ASSIGNMENT_ACTION.REMOVED_BY_MANAGER, authorId });
  }
  return current.length;
}
