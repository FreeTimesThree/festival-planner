// Manager use cases: a manager or owner changes the assignment of another member, at any time.
// Order inside the transaction: event -> actor role -> target membership -> slot/station -> locks -> checks -> write + log.
// The lock is always the TARGET person's row (never the actor's): every path that changes a person's
// assignments must hold that person's lock, see `lockForChange`.
import type { Tx } from '../../../database'
import { ASSIGNMENT_ACTION } from '#shared/domain'
import { AlreadySignedUpError, NotSignedUpError, OverstaffingNeedsConfirmation, wouldOverstaff } from '../entities'
import type { LockedStationSlot } from '../outbound'
import {
  addAssignment,
  assertNoOverlap,
  buildChanges,
  currentCount,
  loadOngoingEvent,
  lockForChange,
  moveAssignment,
  removeAssignment,
  requireManager,
  requireMembership,
  requireSlot,
  requireStation,
  targetStaffing,
  type AssignmentResult,
  type ServiceDeps,
} from './steps'

export interface AssignPersonInput {
  eventId: string
  slotId: string
  stationId: string
  personId: string
  actorId: string
  confirmOverstaffing?: boolean
}
export type MovePersonInput = AssignPersonInput
export interface RemovePersonInput { eventId: string, slotId: string, personId: string, actorId: string }

/** Manager capacity rule: a full normal station needs explicit confirmation; the floater (null) has no capacity. */
async function assertConfirmedIfOverstaffed(tx: Tx, staffing: LockedStationSlot | null, confirmed: boolean | undefined): Promise<void> {
  if (!staffing || confirmed === true) {
    return
  }
  const current = await currentCount(tx, staffing)
  if (wouldOverstaff(staffing.required, current)) {
    throw new OverstaffingNeedsConfirmation(staffing.required, current, current + 1)
  }
}

export async function assignPerson(deps: ServiceDeps, input: AssignPersonInput): Promise<AssignmentResult> {
  const { eventId, slotId, stationId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    const slot = await requireSlot(tx, eventId, slotId)
    const station = await requireStation(tx, eventId, stationId)

    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [stationId] })

    if (existing) {
      throw new AlreadySignedUpError(existing.stationId)
    }
    const staffing = targetStaffing(station, slotId, locked)
    await assertNoOverlap(tx, eventId, personId, slot)
    await assertConfirmedIfOverstaffed(tx, staffing, input.confirmOverstaffing)

    const assignment = await addAssignment(tx, {
      eventId,
      slotId,
      personId,
      stationId,
      action: ASSIGNMENT_ACTION.ASSIGNED_BY_MANAGER,
      authorId: actorId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}

/** Moves the person's assignment in the slot; moving to the current station throws `AlreadySignedUpError`. */
export async function movePerson(deps: ServiceDeps, input: MovePersonInput): Promise<AssignmentResult> {
  const { eventId, slotId, stationId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    const slot = await requireSlot(tx, eventId, slotId)
    const station = await requireStation(tx, eventId, stationId)

    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [stationId] })

    if (!existing) {
      throw new NotSignedUpError()
    }
    if (existing.stationId === stationId) {
      throw new AlreadySignedUpError(existing.stationId)
    }
    const staffing = targetStaffing(station, slotId, locked)
    await assertNoOverlap(tx, eventId, personId, slot)
    await assertConfirmedIfOverstaffed(tx, staffing, input.confirmOverstaffing)

    const assignment = await moveAssignment(tx, existing, {
      stationId,
      action: ASSIGNMENT_ACTION.MOVED_BY_MANAGER,
      authorId: actorId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}

export async function removePerson(deps: ServiceDeps, input: RemovePersonInput): Promise<AssignmentResult> {
  const { eventId, slotId, personId, actorId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireManager(tx, eventId, actorId)
    await requireMembership(tx, eventId, personId)
    await requireSlot(tx, eventId, slotId)

    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [] })

    if (!existing) {
      throw new NotSignedUpError()
    }
    const assignment = await removeAssignment(tx, existing, {
      action: ASSIGNMENT_ACTION.REMOVED_BY_MANAGER,
      authorId: actorId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}
