import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { station as stationTable, stationSlot } from '../../server/database/schema'
import { createTestDb } from '../helpers/db'
import {
  createAssignment,
  createEvent,
  createFloaterStation,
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
  addStationToSlot,
  createStation,
  FloaterHasNoStaffingError,
  listSlotStations,
  StationSelectionError,
  updateStation,
} from '#modules/stations'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const deps = () => ({ db })

const stationCount = async (eventId: string) =>
  (await db.select().from(stationTable).where(eq(stationTable.eventId, eventId))).length

describe('station description', () => {
  it('is set on create, changed and cleared on update, untouched when omitted', async () => {
    const event = await createEvent(db)
    const st = await createStation(deps(), { eventId: event.id, name: 'Bar', description: '  Serve drinks  ' })
    expect(st.description).toBe('Serve drinks')
    expect((await createStation(deps(), { eventId: event.id, name: 'Plain' })).description).toBeNull()
    const renamed = await updateStation(deps(), { eventId: event.id, stationId: st.id, name: 'Bar 2' })
    expect(renamed.description).toBe('Serve drinks')
    const changed = await updateStation(deps(), { eventId: event.id, stationId: st.id, description: 'Pour beer' })
    expect(changed.description).toBe('Pour beer')
    const cleared = await updateStation(deps(), { eventId: event.id, stationId: st.id, description: '' })
    expect(cleared.description).toBeNull()
    await expect(createStation(deps(), { eventId: event.id, name: 'Long', description: 'x'.repeat(2001) })).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('addStationToSlot', () => {
  it('creates a new station and its number together', async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    const { station, stationSlot: row } = await addStationToSlot(deps(), {
      eventId: event.id,
      slotId: slot.id,
      newStation: { name: ' Gate ', location: 'North', description: 'Check tickets' },
      required: 4,
    })
    expect(station).toMatchObject({ name: 'Gate', location: 'North', description: 'Check tickets', kind: STATION_KIND.NORMAL })
    expect(row).toMatchObject({ stationId: station.id, slotId: slot.id, required: 4 })
  })

  it('a failing required creates no station; a failing slot rolls the new station back', async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    for (const required of [0, -1, 1.5, 1001]) {
      await expect(addStationToSlot(deps(), { eventId: event.id, slotId: slot.id, newStation: { name: 'Ghost' }, required })).rejects.toBeInstanceOf(ValidationError)
    }
    await expect(addStationToSlot(deps(), { eventId: event.id, slotId: crypto.randomUUID(), newStation: { name: 'Ghost' }, required: 1 })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(addStationToSlot(deps(), { eventId: event.id, slotId: slot.id, newStation: { name: ' ' }, required: 1 })).rejects.toBeInstanceOf(ValidationError)
    expect(await stationCount(event.id)).toBe(0)
  })

  it('adds an existing station to a second shift; each shift keeps its own number', async () => {
    const event = await createEvent(db)
    const first = await createSlot(db, { eventId: event.id })
    const second = await createSlot(db, { eventId: event.id })
    const st = await insertStation(db, { eventId: event.id })
    await addStationToSlot(deps(), { eventId: event.id, slotId: first.id, stationId: st.id, required: 2 })
    await addStationToSlot(deps(), { eventId: event.id, slotId: second.id, stationId: st.id, required: 5 })
    const rows = await db.select().from(stationSlot).where(eq(stationSlot.stationId, st.id))
    expect(Object.fromEntries(rows.map(r => [r.slotId, r.required]))).toEqual({ [first.id]: 2, [second.id]: 5 })
    expect(await stationCount(event.id)).toBe(1)
  })

  it('refuses the floater, both or none of stationId and newStation, and foreign ids', async () => {
    const event = await createEvent(db)
    const other = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    const floater = await createFloaterStation(db, { eventId: event.id })
    const st = await insertStation(db, { eventId: event.id })
    const foreignStation = await insertStation(db, { eventId: other.id })
    const foreignSlot = await createSlot(db, { eventId: other.id })
    const base = { eventId: event.id, slotId: slot.id, required: 1 }

    await expect(addStationToSlot(deps(), { ...base, stationId: floater.id })).rejects.toBeInstanceOf(FloaterHasNoStaffingError)
    await expect(addStationToSlot(deps(), { ...base, stationId: st.id, newStation: { name: 'X' } })).rejects.toBeInstanceOf(StationSelectionError)
    await expect(addStationToSlot(deps(), base)).rejects.toBeInstanceOf(StationSelectionError)
    await expect(addStationToSlot(deps(), { ...base, stationId: foreignStation.id })).rejects.toBeInstanceOf(StationNotFoundError)
    await expect(addStationToSlot(deps(), { ...base, slotId: foreignSlot.id, stationId: st.id })).rejects.toBeInstanceOf(SlotNotFoundError)
    expect(await db.select().from(stationSlot).where(eq(stationSlot.eventId, event.id))).toHaveLength(0)
    expect(await stationCount(event.id)).toBe(2)
  })

  it('refuses an archived event and creates nothing', async () => {
    const event = await createEvent(db, { status: EVENT_STATUS.ARCHIVED })
    const slot = await createSlot(db, { eventId: event.id })
    await expect(addStationToSlot(deps(), { eventId: event.id, slotId: slot.id, newStation: { name: 'X' }, required: 1 })).rejects.toBeInstanceOf(EventArchivedError)
    expect(await stationCount(event.id)).toBe(0)
  })
})

describe('listSlotStations', () => {
  it('returns the numbers, assignment counts and the floater separately', async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    const otherSlot = await createSlot(db, { eventId: event.id })
    const floater = await createFloaterStation(db, { eventId: event.id })
    const bar = await insertStation(db, { eventId: event.id, name: 'Bar', description: 'Drinks' })
    const gate = await insertStation(db, { eventId: event.id, name: 'Gate' })
    const unused = await insertStation(db, { eventId: event.id, name: 'Unused' })
    await createStationSlot(db, { eventId: event.id, stationId: gate.id, slotId: slot.id, required: 4 })
    await createStationSlot(db, { eventId: event.id, stationId: bar.id, slotId: slot.id, required: 2 })
    await createStationSlot(db, { eventId: event.id, stationId: unused.id, slotId: otherSlot.id, required: 9 })
    const person = await createMember(db, event)
    const other = await createMember(db, event)
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: person.id, stationId: bar.id })
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: other.id, stationId: floater.id })

    const result = await listSlotStations(db, { eventId: event.id, slotId: slot.id })
    expect(result.stations.map(r => [r.station.name, r.required, r.assignmentCount])).toEqual([['Bar', 2, 1], ['Gate', 4, 0]])
    expect(result.stations[0]!.station.description).toBe('Drinks')
    expect(result.floater).toMatchObject({ required: null, assignmentCount: 1 })
    expect(result.floater!.station.id).toBe(floater.id)

    const empty = await listSlotStations(db, { eventId: event.id, slotId: otherSlot.id })
    expect(empty.stations.map(r => r.station.name)).toEqual(['Unused'])
    expect(empty.floater!.assignmentCount).toBe(0)
  })

  it('has no floater entry when the event has none, and refuses a foreign slot', async () => {
    const event = await createEvent(db)
    const other = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id })
    const foreign = await createSlot(db, { eventId: other.id })
    expect(await listSlotStations(db, { eventId: event.id, slotId: slot.id })).toEqual({ stations: [], floater: null })
    await expect(listSlotStations(db, { eventId: event.id, slotId: foreign.id })).rejects.toBeInstanceOf(SlotNotFoundError)
  })
})
