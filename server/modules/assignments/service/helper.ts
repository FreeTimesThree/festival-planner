// Helper use cases: a member changes their own assignment, only before the slot start.
// Order inside the transaction: event -> membership -> slot/station + time -> locks -> checks -> write + log.
import type { Tx } from '../../../database'
import { ASSIGNMENT_ACTION } from '#shared/domain'
import { AlreadySignedUpError, isFull, NotSignedUpError, StationFullError } from '../entities'
import type { LockedStationSlot } from '../outbound'
import {
  addAssignment,
  assertHelperMayChange,
  assertNoOverlap,
  buildChanges,
  currentCount,
  loadOngoingEvent,
  lockForChange,
  moveAssignment,
  removeAssignment,
  requireMembership,
  requireSlot,
  requireStation,
  targetStaffing,
  type AssignmentResult,
  type ServiceDeps,
} from './steps'

export interface SignUpInput { eventId: string, slotId: string, stationId: string, personId: string }
export interface ChangeStationInput { eventId: string, slotId: string, stationId: string, personId: string }
export interface WithdrawInput { eventId: string, slotId: string, personId: string }

/** Helper capacity rule: a full normal station rejects; the floater (null) has no capacity. */
async function assertNotFull(tx: Tx, staffing: LockedStationSlot | null): Promise<void> {
  if (!staffing) {
    return
  }
  const current = await currentCount(tx, staffing)
  if (isFull(staffing.required, current)) {
    throw new StationFullError(staffing.required, current)
  }
}

export async function signUp(deps: ServiceDeps, input: SignUpInput): Promise<AssignmentResult> {
  const { eventId, slotId, stationId, personId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireMembership(tx, eventId, personId)
    const slot = await requireSlot(tx, eventId, slotId)
    const station = await requireStation(tx, eventId, stationId)
    assertHelperMayChange(deps.clock(), slot)

    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [stationId] })

    if (existing) {
      throw new AlreadySignedUpError(existing.stationId)
    }
    const staffing = targetStaffing(station, slotId, locked)
    await assertNoOverlap(tx, eventId, personId, slot)
    await assertNotFull(tx, staffing)

    const assignment = await addAssignment(tx, {
      eventId,
      slotId,
      personId,
      stationId,
      action: ASSIGNMENT_ACTION.SIGNED_UP,
      authorId: personId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}

/**
 * Moves the person's assignment in the slot to another station. Moving to the station the person is
 * already at is rejected with `AlreadySignedUpError` (nothing would change, nothing is logged).
 */
export async function changeStation(deps: ServiceDeps, input: ChangeStationInput): Promise<AssignmentResult> {
  const { eventId, slotId, stationId, personId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireMembership(tx, eventId, personId)
    const slot = await requireSlot(tx, eventId, slotId)
    const station = await requireStation(tx, eventId, stationId)
    assertHelperMayChange(deps.clock(), slot)

    // Locks the new station and the current one (read under the person lock), sorted.
    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [stationId] })

    if (!existing) {
      throw new NotSignedUpError()
    }
    if (existing.stationId === stationId) {
      throw new AlreadySignedUpError(existing.stationId)
    }
    const staffing = targetStaffing(station, slotId, locked)
    await assertNoOverlap(tx, eventId, personId, slot)
    await assertNotFull(tx, staffing)

    const assignment = await moveAssignment(tx, existing, {
      stationId,
      action: ASSIGNMENT_ACTION.STATION_CHANGED,
      authorId: personId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}

export async function withdraw(deps: ServiceDeps, input: WithdrawInput): Promise<AssignmentResult> {
  const { eventId, slotId, personId } = input
  return deps.db.transaction(async (tx) => {
    await loadOngoingEvent(tx, eventId)
    await requireMembership(tx, eventId, personId)
    const slot = await requireSlot(tx, eventId, slotId)
    assertHelperMayChange(deps.clock(), slot)

    // Locks the station of the existing assignment (if normal).
    const { existing, locked } = await lockForChange(tx, { eventId, slotId, personId, stationIds: [] })

    if (!existing) {
      throw new NotSignedUpError()
    }

    const assignment = await removeAssignment(tx, existing, {
      action: ASSIGNMENT_ACTION.WITHDRAWN,
      authorId: personId,
    })
    return { assignment, changes: await buildChanges(tx, locked) }
  })
}
