// Manager use cases: a manager or owner changes the assignment of another member, at any time.
// Order inside the transaction: event -> actor role -> target membership -> shifts (key share) -> locks -> checks -> write + log.
// The lock is always the TARGET person's row (never the actor's): every path that changes a person's
// assignments must hold that person's lock, see `lockForChange`. Capacity is a hard maximum here too.
import { ASSIGNMENT_ACTION } from '#shared/domain'
import { AlreadySignedUpError, NotSignedUpError } from '../entities'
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
} from './steps'

export interface AssignPersonInput { eventId: string, shiftId: string, personId: string, actorId: string }
export interface MovePersonInput { eventId: string, fromShiftId: string, toShiftId: string, personId: string, actorId: string }
export interface RemovePersonInput { eventId: string, shiftId: string, personId: string, actorId: string }

export async function assignPerson(deps: ServiceDeps, input: AssignPersonInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    await requireShift(tx, eventId, shiftId)

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] })
    if (ctx.existingIn(shiftId)) {
      throw new AlreadySignedUpError(shiftId)
    }
    const shift = ctx.shift(shiftId)
    await assertNoOverlap(tx, personId, shift)
    await assertNotFull(tx, shift)

    const assignment = await addAssignment(tx, { shift, personId, action: ASSIGNMENT_ACTION.ASSIGNED_BY_MANAGER, authorId: actorId })
    return { assignment, changes: await buildChanges(tx, ctx.locked) }
  })
}

/** Moves the person from one shift to another; a shift the person already holds throws `AlreadySignedUpError`. */
export async function movePerson(deps: ServiceDeps, input: MovePersonInput): Promise<AssignmentResult> {
  const { eventId, fromShiftId, toShiftId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    await requireShift(tx, eventId, fromShiftId)
    await requireShift(tx, eventId, toShiftId)

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [fromShiftId, toShiftId] })
    const existing = ctx.existingIn(fromShiftId)
    if (!existing) {
      throw new NotSignedUpError()
    }
    if (ctx.existingIn(toShiftId)) {
      throw new AlreadySignedUpError(toShiftId)
    }
    const from = ctx.shift(fromShiftId)
    const to = ctx.shift(toShiftId)
    await assertNoOverlap(tx, personId, to, { excludeShiftId: from.id })
    await assertNotFull(tx, to)

    const assignment = await moveAssignment(tx, existing, { from, to, action: ASSIGNMENT_ACTION.MOVED_BY_MANAGER, authorId: actorId })
    return { assignment, changes: await buildChanges(tx, ctx.locked) }
  })
}

export async function removePerson(deps: ServiceDeps, input: RemovePersonInput): Promise<AssignmentResult> {
  const { eventId, shiftId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    await requireShift(tx, eventId, shiftId)

    const ctx = await lockForChange(tx, { eventId, personId, shiftIds: [shiftId] })
    const existing = ctx.existingIn(shiftId)
    if (!existing) {
      throw new NotSignedUpError()
    }
    const assignment = await removeAssignment(tx, existing, {
      shift: ctx.shift(shiftId),
      action: ASSIGNMENT_ACTION.REMOVED_BY_MANAGER,
      authorId: actorId,
    })
    return { assignment, changes: await buildChanges(tx, ctx.locked) }
  })
}
