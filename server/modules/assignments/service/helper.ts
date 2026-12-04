// Helper use cases: a member changes their own assignment, only before the start of every touched shift.
// Order inside the transaction: event -> membership -> shifts (key share) + time -> locks -> checks -> write + log.
import { ASSIGNMENT_ACTION } from '#shared/domain';
import { AlreadySignedUpError, NotSignedUpError } from '../entities';
import {
  addAssignment,
  assertHelperMayChange,
  assertNoOverlap,
  assertNotFull,
  buildChanges,
  loadOngoingEvent,
  lockForChange,
  moveAssignment,
  removeAssignment,
  requireMembership,
  requireName,
  requireShift,
  type AssignmentResult,
  type ServiceDeps,
} from './steps';

export interface SignUpInput { eventId: string, shiftId: string, personId: string }
export interface ChangeShiftInput { eventId: string, fromShiftId: string, toShiftId: string, personId: string }
export interface WithdrawInput { eventId: string, shiftId: string, personId: string }

export async function signUp(deps: ServiceDeps, input: SignUpInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireMembership(tx, eventId, personId);
    await requireName(tx, personId);
    assertHelperMayChange(deps.clock(), await requireShift(tx, eventId, shiftId));

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] });
    if (ctx.existingIn(shiftId)) {
      throw new AlreadySignedUpError(shiftId);
    }
    const shift = ctx.shift(shiftId);
    await assertNoOverlap(tx, personId, shift);
    await assertNotFull(tx, shift);

    const assignment = await addAssignment(tx, { shift, personId, action: ASSIGNMENT_ACTION.SIGNED_UP, authorId: personId });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}

/**
 * Moves the person from one shift to another (withdraw and sign up in one transaction). The overlap check
 * ignores the shift being left. Moving to a shift the person already holds (also the same shift) throws
 * `AlreadySignedUpError`.
 */
export async function changeShift(deps: ServiceDeps, input: ChangeShiftInput): Promise<AssignmentResult> {
  const { eventId, fromShiftId, toShiftId, personId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireMembership(tx, eventId, personId);
    await requireName(tx, personId);
    const now = deps.clock();
    assertHelperMayChange(now, await requireShift(tx, eventId, fromShiftId));
    assertHelperMayChange(now, await requireShift(tx, eventId, toShiftId));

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

    const assignment = await moveAssignment(tx, existing, { from, to, action: ASSIGNMENT_ACTION.STATION_CHANGED, authorId: personId });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}

export async function withdraw(deps: ServiceDeps, input: WithdrawInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId } = input;
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId);
    await requireMembership(tx, eventId, personId);
    assertHelperMayChange(deps.clock(), await requireShift(tx, eventId, shiftId));

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] });
    const existing = ctx.existingIn(shiftId);
    if (!existing) {
      throw new NotSignedUpError();
    }

    const assignment = await removeAssignment(tx, existing, {
      shift: ctx.shift(shiftId),
      action: ASSIGNMENT_ACTION.WITHDRAWN,
      authorId: personId,
    });
    return { assignment, changes: await buildChanges(tx, ctx.locked) };
  });
}
