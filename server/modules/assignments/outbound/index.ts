import { and, asc, count, eq, gt, lt, ne, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { DbOrTx } from '../../../database'
import { assignment, assignmentLog, membership, person, slot, station, stationSlot } from '../../../database/schema'
import { STATION_KIND } from '#shared/domain'
import type { TimeRange } from '#shared/time'

export type AssignmentRow = typeof assignment.$inferSelect
export type AssignmentLogEntry = typeof assignmentLog.$inferInsert
export type SlotRow = typeof slot.$inferSelect
export type StationRow = typeof station.$inferSelect
export type MembershipRow = typeof membership.$inferSelect

export interface StationSlotKey { stationId: string, slotId: string }
export interface LockedStationSlot { eventId: string, stationId: string, slotId: string, required: number }

export interface OverlappingAssignment {
  assignmentId: string
  slotId: string
  slotName: string
  startsAt: Date
  endsAt: Date
  stationId: string
  stationName: string
  stationKind: StationRow['kind']
}

/** Serializes all changes of one person: `SELECT id FROM person WHERE id = $1 FOR UPDATE`. */
export async function lockPerson(tx: DbOrTx, personId: string): Promise<void> {
  await tx.select({ id: person.id }).from(person).where(eq(person.id, personId)).for('update')
}

/**
 * Locks the `station_slot` rows in ascending (station_id, slot_id) order (deadlock-free).
 * Floater stations have no rows and are ignored (detected through `station.kind`).
 */
export async function lockStationSlots(tx: DbOrTx, keys: StationSlotKey[]): Promise<LockedStationSlot[]> {
  if (keys.length === 0) {
    return []
  }
  const wanted = or(...keys.map(k => and(eq(stationSlot.stationId, k.stationId), eq(stationSlot.slotId, k.slotId)))) as SQL
  return tx
    .select({
      eventId: stationSlot.eventId,
      stationId: stationSlot.stationId,
      slotId: stationSlot.slotId,
      required: stationSlot.required,
    })
    .from(stationSlot)
    .innerJoin(station, and(eq(station.eventId, stationSlot.eventId), eq(station.id, stationSlot.stationId)))
    .where(and(wanted, ne(station.kind, STATION_KIND.FLOATER)))
    .orderBy(asc(stationSlot.stationId), asc(stationSlot.slotId))
    .for('update', { of: stationSlot })
}

export async function getMembership(tx: DbOrTx, eventId: string, personId: string): Promise<MembershipRow | null> {
  const [row] = await tx.select().from(membership)
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)))
  return row ?? null
}

/**
 * Reads the slot. With `lock: 'share'` the row is read `FOR SHARE`: it conflicts with the `FOR UPDATE` of
 * `updateSlot`/`deleteSlot` (slots module), so a time change and a sign-up serialize, and a statement that
 * waited re-reads the committed newest row (READ COMMITTED). Several share locks do not block each other.
 */
export async function getSlot(
  tx: DbOrTx,
  eventId: string,
  slotId: string,
  options: { lock?: 'share' } = {},
): Promise<SlotRow | null> {
  const query = tx.select().from(slot).where(and(eq(slot.eventId, eventId), eq(slot.id, slotId)))
  const [row] = options.lock === 'share' ? await query.for('share') : await query
  return row ?? null
}

export async function getStation(tx: DbOrTx, eventId: string, stationId: string): Promise<StationRow | null> {
  const [row] = await tx.select().from(station).where(and(eq(station.eventId, eventId), eq(station.id, stationId)))
  return row ?? null
}

export async function findAssignmentOfPersonInSlot(
  tx: DbOrTx,
  eventId: string,
  personId: string,
  slotId: string,
): Promise<AssignmentRow | null> {
  const [row] = await tx.select().from(assignment).where(and(
    eq(assignment.eventId, eventId),
    eq(assignment.personId, personId),
    eq(assignment.slotId, slotId),
  ))
  return row ?? null
}

/** The person's assignments whose slot overlaps the half-open range, ordered by slot start. */
export async function findOverlappingAssignments(
  tx: DbOrTx,
  eventId: string,
  personId: string,
  range: TimeRange,
  options: { excludeSlotId?: string } = {},
): Promise<OverlappingAssignment[]> {
  return tx
    .select({
      assignmentId: assignment.id,
      slotId: slot.id,
      slotName: slot.name,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      stationId: station.id,
      stationName: station.name,
      stationKind: station.kind,
    })
    .from(assignment)
    .innerJoin(slot, and(eq(slot.eventId, assignment.eventId), eq(slot.id, assignment.slotId)))
    .innerJoin(station, and(eq(station.eventId, assignment.eventId), eq(station.id, assignment.stationId)))
    .where(and(
      eq(assignment.eventId, eventId),
      eq(assignment.personId, personId),
      lt(slot.startsAt, range.endsAt),
      gt(slot.endsAt, range.startsAt),
      options.excludeSlotId ? ne(slot.id, options.excludeSlotId) : undefined,
    ))
    .orderBy(asc(slot.startsAt), asc(slot.id))
}

export async function countForStationSlot(tx: DbOrTx, eventId: string, stationId: string, slotId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(and(
    eq(assignment.eventId, eventId),
    eq(assignment.stationId, stationId),
    eq(assignment.slotId, slotId),
  ))
  return row?.n ?? 0
}

export async function insertAssignment(
  tx: DbOrTx,
  values: Pick<typeof assignment.$inferInsert, 'eventId' | 'slotId' | 'personId' | 'stationId'>,
): Promise<AssignmentRow> {
  const [row] = await tx.insert(assignment).values(values).returning()
  if (!row) {
    throw new Error('insertAssignment returned no row')
  }
  return row
}

export async function updateAssignmentStation(
  tx: DbOrTx,
  eventId: string,
  assignmentId: string,
  stationId: string,
): Promise<AssignmentRow | null> {
  const [row] = await tx.update(assignment).set({ stationId })
    .where(and(eq(assignment.eventId, eventId), eq(assignment.id, assignmentId)))
    .returning()
  return row ?? null
}

/** Returns true when a row was deleted. */
export async function deleteAssignment(tx: DbOrTx, eventId: string, assignmentId: string): Promise<boolean> {
  const rows = await tx.delete(assignment)
    .where(and(eq(assignment.eventId, eventId), eq(assignment.id, assignmentId)))
    .returning({ id: assignment.id })
  return rows.length > 0
}

export async function insertLog(tx: DbOrTx, entry: AssignmentLogEntry): Promise<typeof assignmentLog.$inferSelect> {
  const [row] = await tx.insert(assignmentLog).values(entry).returning()
  if (!row) {
    throw new Error('insertLog returned no row')
  }
  return row
}

export async function countForSlot(tx: DbOrTx, slotId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(eq(assignment.slotId, slotId))
  return row?.n ?? 0
}

export async function countForEvent(tx: DbOrTx, eventId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(eq(assignment.eventId, eventId))
  return row?.n ?? 0
}

export async function countForStation(tx: DbOrTx, stationId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(eq(assignment.stationId, stationId))
  return row?.n ?? 0
}

export async function countForStationSlotById(tx: DbOrTx, stationId: string, slotId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment)
    .where(and(eq(assignment.stationId, stationId), eq(assignment.slotId, slotId)))
  return row?.n ?? 0
}

/** For every person assigned in `slotId`: their other assignments overlapping the given range. */
export async function findConflictsForRange(
  tx: DbOrTx,
  eventId: string,
  slotId: string,
  range: TimeRange,
): Promise<Array<{ personId: string } & OverlappingAssignment>> {
  const own = sql`${assignment.personId} IN (SELECT person_id FROM assignment WHERE event_id = ${eventId} AND slot_id = ${slotId})`
  return tx
    .select({
      personId: assignment.personId,
      assignmentId: assignment.id,
      slotId: slot.id,
      slotName: slot.name,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      stationId: station.id,
      stationName: station.name,
      stationKind: station.kind,
    })
    .from(assignment)
    .innerJoin(slot, and(eq(slot.eventId, assignment.eventId), eq(slot.id, assignment.slotId)))
    .innerJoin(station, and(eq(station.eventId, assignment.eventId), eq(station.id, assignment.stationId)))
    .where(and(
      eq(assignment.eventId, eventId),
      own,
      ne(assignment.slotId, slotId),
      lt(slot.startsAt, range.endsAt),
      gt(slot.endsAt, range.startsAt),
    ))
    .orderBy(asc(assignment.personId), asc(slot.startsAt), asc(slot.id))
}
