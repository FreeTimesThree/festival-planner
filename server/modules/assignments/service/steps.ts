// Shared steps of the assignment use cases (helper paths here, manager paths reuse them).
// Internal to the module: not re-exported from index.ts.
//
// Lock order, always: person row first, then the touched `station_slot` rows in ascending
// (station_id, slot_id) order. The floater station takes no lock. Before the person lock, `requireSlot`
// takes a share lock on the `slot` row (see there).
import type { Database, Tx } from '../../../database'
import { getEvent, type Event } from '#modules/events'
import { EVENT_STATUS, STATION_KIND } from '#shared/domain'
import type { AssignmentAction } from '#shared/domain'
import {
  EventNotOngoingError,
  helperMayChange,
  isManager,
  NotManagerError,
  NotMemberError,
  OverlapError,
  SlotNotFoundError,
  SlotStartedError,
  StationNotFoundError,
  StationNotInSlotError,
  understaffed,
} from '../entities'
import {
  countForStationSlot,
  deleteAssignment,
  findAssignmentOfPersonInSlot,
  findOverlappingAssignments,
  getMembership,
  getSlot,
  getStation,
  insertAssignment,
  insertLog,
  lockPerson,
  lockStationSlots,
  updateAssignmentStation,
  type AssignmentRow,
  type LockedStationSlot,
  type MembershipRow,
  type SlotRow,
  type StationRow,
  type StationSlotKey,
} from '../outbound'

/** Dependencies of every service function; the clock is injectable for tests. */
export interface ServiceDeps {
  db: Database
  clock: () => Date
}

/** One affected normal station slot after the change (input for the later understaffing notice). */
export interface StaffingChange {
  stationId: string
  slotId: string
  required: number
  countAfter: number
  belowRequired: boolean
}

export interface AssignmentResult {
  /** The assignment after the change; for a withdrawal or removal the deleted row. */
  assignment: AssignmentRow
  changes: StaffingChange[]
}

// Step 1
export async function loadOngoingEvent(tx: Tx, eventId: string): Promise<Event> {
  const event = await getEvent(tx, eventId)
  if (event.status !== EVENT_STATUS.ONGOING) {
    throw new EventNotOngoingError(event.status)
  }
  return event
}

// Step 2
export async function requireMembership(tx: Tx, eventId: string, personId: string): Promise<MembershipRow> {
  const membership = await getMembership(tx, eventId, personId)
  if (!membership) {
    throw new NotMemberError()
  }
  return membership
}

/** Manager rule: the actor's own membership is loaded here; it must carry the manager or owner flag. */
export async function requireManager(tx: Tx, eventId: string, actorId: string): Promise<MembershipRow> {
  const membership = await getMembership(tx, eventId, actorId)
  if (!membership || !isManager(membership)) {
    throw new NotManagerError()
  }
  return membership
}

// Step 3
/**
 * Reads the slot under `FOR SHARE`, so its times stay valid until commit: `updateSlot`/`deleteSlot` lock the
 * slot `FOR UPDATE` and wait for us (or we wait for them and then see their committed times). Without it a
 * concurrent time change could slip between our overlap check and our insert.
 *
 * Deadlock reasoning: the slot share lock is the first row lock of every assignment path (before the
 * person lock and the `station_slot` locks), so no path holds a person or `station_slot` lock while waiting
 * for a slot lock. The slots module takes only the slot row `FOR UPDATE` (nothing else is locked while
 * waiting for it, and it holds no person or `station_slot` lock), so it cannot be part of a cycle. Share
 * locks do not conflict with each other. A path waiting for the slot holds no other row lock; a path
 * waiting for person or `station_slot` locks only waits for holders that already own their slot share lock.
 */
export async function requireSlot(tx: Tx, eventId: string, slotId: string): Promise<SlotRow> {
  const slot = await getSlot(tx, eventId, slotId, { lock: 'share' })
  if (!slot) {
    throw new SlotNotFoundError(slotId)
  }
  return slot
}

export async function requireStation(tx: Tx, eventId: string, stationId: string): Promise<StationRow> {
  const station = await getStation(tx, eventId, stationId)
  if (!station) {
    throw new StationNotFoundError(stationId)
  }
  return station
}

/** Helper rule: changes only strictly before the slot start. */
export function assertHelperMayChange(now: Date, slot: Pick<SlotRow, 'startsAt'>): void {
  if (!helperMayChange(now, slot.startsAt)) {
    throw new SlotStartedError(slot.startsAt)
  }
}

export interface LockedContext {
  /** The person's assignment in the slot, read under the person lock (stable until commit). */
  existing: AssignmentRow | null
  /** Locked `station_slot` rows of normal stations, ascending (station_id, slot_id). */
  locked: LockedStationSlot[]
}

/**
 * Step 4: locks the person, reads their assignment in the slot, then locks the `station_slot` rows of
 * the given stations plus the station of the existing assignment. Every path that changes the
 * assignments of a person holds that person's lock, so `existing` cannot change until commit.
 */
export async function lockForChange(
  tx: Tx,
  input: { eventId: string, slotId: string, personId: string, stationIds: string[] },
): Promise<LockedContext> {
  await lockPerson(tx, input.personId)
  const existing = await findAssignmentOfPersonInSlot(tx, input.eventId, input.personId, input.slotId)
  const stationIds = new Set(input.stationIds)
  if (existing) {
    stationIds.add(existing.stationId)
  }
  const keys: StationSlotKey[] = [...stationIds]
    .sort()
    .map(stationId => ({ stationId, slotId: input.slotId }))
  const locked = await lockStationSlots(tx, keys)
  return { existing, locked }
}

/**
 * The locked staffing row of the target station, or null for the floater.
 * A normal station without a `station_slot` row for the slot throws `StationNotInSlotError`.
 */
export function targetStaffing(station: StationRow, slotId: string, locked: LockedStationSlot[]): LockedStationSlot | null {
  if (station.kind === STATION_KIND.FLOATER) {
    return null
  }
  const row = locked.find(l => l.stationId === station.id && l.slotId === slotId)
  if (!row) {
    throw new StationNotInSlotError()
  }
  return row
}

/** Overlap with the person's assignments in other slots; throws naming the first conflict (by start). */
export async function assertNoOverlap(tx: Tx, eventId: string, personId: string, slot: SlotRow): Promise<void> {
  const [first] = await findOverlappingAssignments(tx, eventId, personId, slot, { excludeSlotId: slot.id })
  if (first) {
    throw new OverlapError({
      slotId: first.slotId,
      slotName: first.slotName,
      startsAt: first.startsAt,
      endsAt: first.endsAt,
      stationId: first.stationId,
      stationName: first.stationName,
    })
  }
}

/** Current number of assignments on a locked staffing row (exact while the lock is held). */
export async function currentCount(tx: Tx, row: LockedStationSlot): Promise<number> {
  return countForStationSlot(tx, row.eventId, row.stationId, row.slotId)
}

// Step 6: each write goes with exactly one log row.
export async function addAssignment(
  tx: Tx,
  input: { eventId: string, slotId: string, personId: string, stationId: string, action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const row = await insertAssignment(tx, {
    eventId: input.eventId,
    slotId: input.slotId,
    personId: input.personId,
    stationId: input.stationId,
  })
  await insertLog(tx, {
    eventId: row.eventId,
    slotId: row.slotId,
    personId: row.personId,
    stationId: row.stationId,
    previousStationId: null,
    action: input.action,
    authorId: input.authorId,
  })
  return row
}

export async function moveAssignment(
  tx: Tx,
  existing: AssignmentRow,
  input: { stationId: string, action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const row = await updateAssignmentStation(tx, existing.eventId, existing.id, input.stationId)
  if (!row) {
    throw new Error(`moveAssignment: assignment ${existing.id} vanished under lock`)
  }
  await insertLog(tx, {
    eventId: row.eventId,
    slotId: row.slotId,
    personId: row.personId,
    stationId: row.stationId,
    previousStationId: existing.stationId,
    action: input.action,
    authorId: input.authorId,
  })
  return row
}

export async function removeAssignment(
  tx: Tx,
  existing: AssignmentRow,
  input: { action: AssignmentAction, authorId: string },
): Promise<AssignmentRow> {
  const deleted = await deleteAssignment(tx, existing.eventId, existing.id)
  if (!deleted) {
    throw new Error(`removeAssignment: assignment ${existing.id} vanished under lock`)
  }
  await insertLog(tx, {
    eventId: existing.eventId,
    slotId: existing.slotId,
    personId: existing.personId,
    stationId: null,
    previousStationId: existing.stationId,
    action: input.action,
    authorId: input.authorId,
  })
  return existing
}

// Step 7: counts after the write for every locked (i.e. affected normal) station slot.
export async function buildChanges(tx: Tx, locked: LockedStationSlot[]): Promise<StaffingChange[]> {
  const changes: StaffingChange[] = []
  for (const row of locked) {
    const countAfter = await currentCount(tx, row)
    changes.push({
      stationId: row.stationId,
      slotId: row.slotId,
      required: row.required,
      countAfter,
      belowRequired: understaffed(row.required, countAfter),
    })
  }
  return changes
}
