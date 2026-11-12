import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { assignment } from '../../server/database/schema'
import { createTestDb } from '../helpers/db'
import {
  createAssignment,
  createEvent,
  createMember,
  createSlot,
  createStation as insertStation,
  createStationSlot,
} from '../helpers/factories'
import { EVENT_STATUS, STATION_KIND } from '#shared/domain'
import { ValidationError } from '#shared/errors'
import { SlotNotFoundError, StationNotFoundError } from '#modules/assignments'
import { EventArchivedError } from '#modules/events'
import {
  createFloaterStation,
  createStation,
  deleteStation,
  FloaterHasNoStaffingError,
  FloaterStationExistsError,
  FloaterStationProtectedError,
  listStations,
  listStationSlots,
  removeStationSlot,
  setRequired,
  StationHasAssignmentsError,
  StationSlotHasAssignmentsError,
  updateStation,
} from '#modules/stations'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const deps = () => ({ db })

async function setup(status: typeof EVENT_STATUS[keyof typeof EVENT_STATUS] = EVENT_STATUS.ONGOING) {
  const event = await createEvent(db, { status })
  const slot = await createSlot(db, { eventId: event.id })
  const st = await insertStation(db, { eventId: event.id })
  return { event, slot, st }
}

describe('stations', () => {
  it('creates, updates and lists a station', async () => {
    const event = await createEvent(db)
    const created = await createStation(deps(), { eventId: event.id, name: '  Bar  ', location: ' Hall 1 ' })
    expect(created).toMatchObject({ name: 'Bar', location: 'Hall 1', kind: STATION_KIND.NORMAL })
    const updated = await updateStation(deps(), { eventId: event.id, stationId: created.id, name: 'Bar 2' })
    expect(updated).toMatchObject({ name: 'Bar 2', location: 'Hall 1' })
    const cleared = await updateStation(deps(), { eventId: event.id, stationId: created.id, location: '' })
    expect(cleared.location).toBeNull()
    expect((await listStations(db, event.id)).map(s => s.id)).toEqual([created.id])
  })

  it('rejects whitespace-only and empty names', async () => {
    const event = await createEvent(db)
    await expect(createStation(deps(), { eventId: event.id, name: '   ' })).rejects.toBeInstanceOf(ValidationError)
    await expect(createStation(deps(), { eventId: event.id, name: '' })).rejects.toBeInstanceOf(ValidationError)
    const st = await createStation(deps(), { eventId: event.id, name: 'X' })
    await expect(updateStation(deps(), { eventId: event.id, stationId: st.id, name: ' ' })).rejects.toBeInstanceOf(ValidationError)
  })

  it('floater: created once, protected from update, delete and setRequired', async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    const floater = await db.transaction(tx => createFloaterStation(tx, event.id))
    expect(floater).toMatchObject({ kind: STATION_KIND.FLOATER, name: '' })
    await expect(db.transaction(tx => createFloaterStation(tx, event.id))).rejects.toBeInstanceOf(FloaterStationExistsError)
    await expect(updateStation(deps(), { eventId: event.id, stationId: floater.id, name: 'x' })).rejects.toBeInstanceOf(FloaterStationProtectedError)
    await expect(deleteStation(deps(), { eventId: event.id, stationId: floater.id })).rejects.toBeInstanceOf(FloaterStationProtectedError)
    await expect(setRequired(deps(), { eventId: event.id, stationId: floater.id, slotId: slot.id, required: 1 })).rejects.toBeInstanceOf(FloaterHasNoStaffingError)
  })

  it('setRequired creates then updates; rejects 0 and non-integers', async () => {
    const { event, slot, st } = await setup()
    const ref = { eventId: event.id, stationId: st.id, slotId: slot.id }
    expect((await setRequired(deps(), { ...ref, required: 2 })).required).toBe(2)
    expect((await setRequired(deps(), { ...ref, required: 5 })).required).toBe(5)
    expect(await listStationSlots(db, event.id)).toHaveLength(1)
    await expect(setRequired(deps(), { ...ref, required: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(setRequired(deps(), { ...ref, required: 1.5 })).rejects.toBeInstanceOf(ValidationError)
  })

  it('lowering required below the current count keeps all assignments', async () => {
    const { event, slot, st } = await setup()
    await createStationSlot(db, { eventId: event.id, stationId: st.id, slotId: slot.id, required: 3 })
    for (let i = 0; i < 3; i++) {
      const p = await createMember(db, event)
      await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: p.id, stationId: st.id })
    }
    await setRequired(deps(), { eventId: event.id, stationId: st.id, slotId: slot.id, required: 1 })
    expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id))).toHaveLength(3)
  })

  it('deleteStation and removeStationSlot are rejected while assignments exist', async () => {
    const { event, slot, st } = await setup()
    await createStationSlot(db, { eventId: event.id, stationId: st.id, slotId: slot.id })
    const p = await createMember(db, event)
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: p.id, stationId: st.id })
    const ref = { eventId: event.id, stationId: st.id, slotId: slot.id }

    await expect(removeStationSlot(deps(), ref)).rejects.toMatchObject({ name: 'StationSlotHasAssignmentsError', count: 1 })
    await expect(removeStationSlot(deps(), ref)).rejects.toBeInstanceOf(StationSlotHasAssignmentsError)
    await expect(deleteStation(deps(), ref)).rejects.toMatchObject({ name: 'StationHasAssignmentsError', count: 1 })
    await expect(deleteStation(deps(), ref)).rejects.toBeInstanceOf(StationHasAssignmentsError)

    await db.delete(assignment).where(eq(assignment.eventId, event.id))
    await removeStationSlot(deps(), ref)
    expect(await listStationSlots(db, event.id)).toHaveLength(0)
    await createStationSlot(db, ref)
    await deleteStation(deps(), ref)
    expect(await listStations(db, event.id)).toHaveLength(0)
    expect(await listStationSlots(db, event.id)).toHaveLength(0)
  })

  it('rejects ids of another event as not found', async () => {
    const a = await setup()
    const b = await setup()
    await expect(updateStation(deps(), { eventId: a.event.id, stationId: b.st.id, name: 'x' })).rejects.toBeInstanceOf(StationNotFoundError)
    await expect(deleteStation(deps(), { eventId: a.event.id, stationId: b.st.id })).rejects.toBeInstanceOf(StationNotFoundError)
    await expect(setRequired(deps(), { eventId: a.event.id, stationId: b.st.id, slotId: a.slot.id, required: 1 })).rejects.toBeInstanceOf(StationNotFoundError)
    await expect(setRequired(deps(), { eventId: a.event.id, stationId: a.st.id, slotId: b.slot.id, required: 1 })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(removeStationSlot(deps(), { eventId: a.event.id, stationId: a.st.id, slotId: b.slot.id })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(removeStationSlot(deps(), { eventId: a.event.id, stationId: b.st.id, slotId: a.slot.id })).rejects.toBeInstanceOf(StationNotFoundError)
  })

  it('archived events reject every write; concept and ongoing work', async () => {
    const { event, slot, st } = await setup(EVENT_STATUS.ARCHIVED)
    const ref = { eventId: event.id, stationId: st.id, slotId: slot.id }
    await expect(createStation(deps(), { eventId: event.id, name: 'x' })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(updateStation(deps(), { ...ref, name: 'x' })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(deleteStation(deps(), ref)).rejects.toBeInstanceOf(EventArchivedError)
    await expect(setRequired(deps(), { ...ref, required: 1 })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(removeStationSlot(deps(), ref)).rejects.toBeInstanceOf(EventArchivedError)
    // floater helper has no event check: it runs inside event creation

    for (const status of [EVENT_STATUS.CONCEPT, EVENT_STATUS.ONGOING]) {
      const ok = await setup(status)
      const r = { eventId: ok.event.id, stationId: ok.st.id, slotId: ok.slot.id }
      await createStation(deps(), { eventId: ok.event.id, name: 'x' })
      await setRequired(deps(), { ...r, required: 1 })
      await removeStationSlot(deps(), r)
      await deleteStation(deps(), r)
    }
  })
})
