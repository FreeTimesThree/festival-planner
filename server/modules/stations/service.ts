import { and, asc, eq } from 'drizzle-orm'
import type { Database, DbOrTx, Tx } from '../../database'
import { slot, station, stationSlot } from '../../database/schema'
import { assertEventWritable, getEvent } from '#modules/events'
import {
  countAssignmentsForStation,
  countAssignmentsForStationSlot,
  SlotNotFoundError,
  StationNotFoundError,
} from '#modules/assignments'
import { STATION_KIND } from '#shared/domain'
import { parseOrThrow } from '#shared/errors'
import { requiredSchema, stationInputSchema } from '#shared/schemas'
import {
  FloaterHasNoStaffingError,
  FloaterStationExistsError,
  FloaterStationProtectedError,
  StationHasAssignmentsError,
  StationSelectionError,
  StationSlotHasAssignmentsError,
} from './errors'

export type Station = typeof station.$inferSelect
export type StationSlot = typeof stationSlot.$inferSelect

interface Deps { db: Database }

async function assertWritableEvent(tx: DbOrTx, eventId: string) {
  assertEventWritable(await getEvent(tx, eventId))
}

/** Loads the station of this event; `lock` takes a row lock that also blocks assignment inserts (FK key-share). */
async function loadStation(tx: DbOrTx, eventId: string, stationId: string, lock = false): Promise<Station> {
  const query = tx.select().from(station).where(and(eq(station.eventId, eventId), eq(station.id, stationId))).limit(1)
  const [row] = lock ? await query.for('update') : await query
  if (!row) {
    throw new StationNotFoundError(stationId)
  }
  return row
}

export async function createStation(deps: Deps, input: { eventId: string, name: string, location?: string, description?: string }): Promise<Station> {
  const data = parseOrThrow(stationInputSchema, { name: input.name, location: input.location, description: input.description })
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const [row] = await tx.insert(station).values({
      eventId: input.eventId,
      name: data.name,
      location: data.location ?? null,
      description: data.description ?? null,
      kind: STATION_KIND.NORMAL,
    }).returning()
    return row!
  })
}

export async function updateStation(
  deps: Deps,
  input: { eventId: string, stationId: string, name?: string, location?: string, description?: string },
): Promise<Station> {
  const hasName = input.name !== undefined
  const hasLocation = input.location !== undefined
  const hasDescription = input.description !== undefined
  const data = parseOrThrow(stationInputSchema.partial(), { name: input.name, location: input.location, description: input.description })
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const current = await loadStation(tx, input.eventId, input.stationId, true)
    if (current.kind === STATION_KIND.FLOATER) {
      throw new FloaterStationProtectedError(current.id)
    }
    const set: Partial<typeof station.$inferInsert> = {}
    if (hasName) set.name = data.name!
    // an empty location or description clears it
    if (hasLocation) set.location = data.location ?? null
    if (hasDescription) set.description = data.description ?? null
    if (Object.keys(set).length === 0) {
      return current
    }
    const [row] = await tx.update(station).set(set).where(eq(station.id, current.id)).returning()
    return row!
  })
}

export async function deleteStation(deps: Deps, input: { eventId: string, stationId: string }): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const current = await loadStation(tx, input.eventId, input.stationId, true)
    if (current.kind === STATION_KIND.FLOATER) {
      throw new FloaterStationProtectedError(current.id)
    }
    const count = await countAssignmentsForStation(tx, current.id)
    if (count > 0) {
      throw new StationHasAssignmentsError(count)
    }
    await tx.delete(station).where(eq(station.id, current.id))
  })
}

/** Runs inside the caller's transaction (event creation). One floater per event, enforced by a unique index. */
export async function createFloaterStation(tx: Tx, eventId: string): Promise<Station> {
  const [row] = await tx.insert(station)
    .values({ eventId, name: '', kind: STATION_KIND.FLOATER })
    .onConflictDoNothing()
    .returning()
  if (!row) {
    throw new FloaterStationExistsError(eventId)
  }
  return row
}

export async function setRequired(
  deps: Deps,
  input: { eventId: string, stationId: string, slotId: string, required: number },
): Promise<StationSlot> {
  const required = parseOrThrow(requiredSchema, input.required)
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const current = await loadStation(tx, input.eventId, input.stationId)
    await loadSlot(tx, input.eventId, input.slotId)
    if (current.kind === STATION_KIND.FLOATER) {
      throw new FloaterHasNoStaffingError(current.id)
    }
    // lowering below the current count removes nobody
    const [row] = await tx.insert(stationSlot)
      .values({ eventId: input.eventId, stationId: current.id, slotId: input.slotId, required })
      .onConflictDoUpdate({ target: [stationSlot.stationId, stationSlot.slotId], set: { required } })
      .returning()
    return row!
  })
}

/**
 * Gives a station a staffing number in a shift: either an existing station of the event or a new one,
 * created in the same transaction (a failure later on leaves no station behind). Exactly one of the two.
 */
export async function addStationToSlot(
  deps: Deps,
  input: {
    eventId: string
    slotId: string
    stationId?: string
    newStation?: { name: string, location?: string, description?: string }
    required: number
  },
): Promise<{ station: Station, stationSlot: StationSlot }> {
  if ((input.stationId === undefined) === (input.newStation === undefined)) {
    throw new StationSelectionError()
  }
  const required = parseOrThrow(requiredSchema, input.required)
  const newData = input.newStation ? parseOrThrow(stationInputSchema, input.newStation) : undefined
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    await loadSlot(tx, input.eventId, input.slotId)
    let st: Station
    if (newData) {
      const [created] = await tx.insert(station).values({
        eventId: input.eventId,
        name: newData.name,
        location: newData.location ?? null,
        description: newData.description ?? null,
        kind: STATION_KIND.NORMAL,
      }).returning()
      st = created!
    }
    else {
      st = await loadStation(tx, input.eventId, input.stationId!)
      if (st.kind === STATION_KIND.FLOATER) {
        throw new FloaterHasNoStaffingError(st.id)
      }
    }
    const [row] = await tx.insert(stationSlot)
      .values({ eventId: input.eventId, stationId: st.id, slotId: input.slotId, required })
      .onConflictDoUpdate({ target: [stationSlot.stationId, stationSlot.slotId], set: { required } })
      .returning()
    return { station: st, stationSlot: row! }
  })
}

export interface SlotStationRow {
  station: Station
  /** Null when the station has no staffing number in this shift (only the floater can show up without one). */
  required: number | null
  assignmentCount: number
}

/** The stations of a shift with their numbers and current sign-ups; the floater is returned separately. */
export async function listSlotStations(
  db: DbOrTx,
  input: { eventId: string, slotId: string },
): Promise<{ stations: SlotStationRow[], floater: SlotStationRow | null }> {
  await getEvent(db, input.eventId)
  await loadSlot(db, input.eventId, input.slotId)
  const rows = await db.select({ station, required: stationSlot.required }).from(stationSlot)
    .innerJoin(station, eq(station.id, stationSlot.stationId))
    .where(and(eq(stationSlot.eventId, input.eventId), eq(stationSlot.slotId, input.slotId)))
    .orderBy(asc(station.name), asc(station.id))
  const stations: SlotStationRow[] = []
  for (const row of rows) {
    if (row.station.kind === STATION_KIND.FLOATER) continue
    stations.push({
      station: row.station,
      required: row.required,
      assignmentCount: await countAssignmentsForStationSlot(db, row.station.id, input.slotId),
    })
  }
  const [floaterStation] = await db.select().from(station)
    .where(and(eq(station.eventId, input.eventId), eq(station.kind, STATION_KIND.FLOATER))).limit(1)
  const floater = floaterStation
    ? { station: floaterStation, required: null, assignmentCount: await countAssignmentsForStationSlot(db, floaterStation.id, input.slotId) }
    : null
  return { stations, floater }
}

async function loadSlot(tx: DbOrTx, eventId: string, slotId: string) {
  const [row] = await tx.select({ id: slot.id }).from(slot)
    .where(and(eq(slot.eventId, eventId), eq(slot.id, slotId))).limit(1)
  if (!row) {
    throw new SlotNotFoundError(slotId)
  }
}

export async function removeStationSlot(
  deps: Deps,
  input: { eventId: string, stationId: string, slotId: string },
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    await loadStation(tx, input.eventId, input.stationId)
    await loadSlot(tx, input.eventId, input.slotId)
    // the same lock as sign-up takes, so no assignment slips in between count and delete
    const [row] = await tx.select().from(stationSlot)
      .where(and(eq(stationSlot.stationId, input.stationId), eq(stationSlot.slotId, input.slotId), eq(stationSlot.eventId, input.eventId)))
      .for('update')
    if (!row) {
      return
    }
    const count = await countAssignmentsForStationSlot(tx, input.stationId, input.slotId)
    if (count > 0) {
      throw new StationSlotHasAssignmentsError(count)
    }
    await tx.delete(stationSlot).where(and(eq(stationSlot.stationId, input.stationId), eq(stationSlot.slotId, input.slotId)))
  })
}

export async function listStations(db: DbOrTx, eventId: string): Promise<Station[]> {
  return db.select().from(station).where(eq(station.eventId, eventId)).orderBy(station.name, station.id)
}

export async function listStationSlots(db: DbOrTx, eventId: string): Promise<StationSlot[]> {
  return db.select().from(stationSlot).where(eq(stationSlot.eventId, eventId))
}
