import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDb } from '../../helpers/db'
import {
  createAssignment,
  createEvent,
  createFloaterStation,
  createMember,
  createSlot,
  createStation,
  createStationSlot,
} from '../../helpers/factories'
import { ASSIGNMENT_ACTION } from '../../../shared/domain'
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
  lockStationSlots,
  updateAssignmentStation,
} from '../../../server/modules/assignments/outbound'
import {
  countAssignmentsForSlot,
  countAssignmentsForStation,
  countAssignmentsForStationSlot,
  listConflictsForSlotTimeChange,
} from '../../../server/modules/assignments'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const H = 3600_000
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * H)

async function setup() {
  const event = await createEvent(db)
  const person = await createMember(db, event)
  const station = await createStation(db, { eventId: event.id, name: 'Bar' })
  const base = event.startsAt
  return { event, person, station, base }
}

describe('findOverlappingAssignments', () => {
  it('finds an overlapping slot, not a touching one', async () => {
    const { event, person, station, base } = await setup()
    const a = await createSlot(db, { eventId: event.id, name: 'A', startsAt: at(base, 0), endsAt: at(base, 2) })
    const touching = await createSlot(db, { eventId: event.id, name: 'T', startsAt: at(base, 2), endsAt: at(base, 3) })
    await createAssignment(db, { eventId: event.id, slotId: a.id, personId: person.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: touching.id, personId: person.id, stationId: station.id })

    const hit = await findOverlappingAssignments(db, event.id, person.id, { startsAt: at(base, 1), endsAt: at(base, 2) })
    expect(hit).toHaveLength(1)
    expect(hit[0]).toMatchObject({ slotId: a.id, slotName: 'A', stationId: station.id, stationName: 'Bar', startsAt: a.startsAt, endsAt: a.endsAt })
    const none = await findOverlappingAssignments(db, event.id, person.id, { startsAt: at(base, 3), endsAt: at(base, 4) })
    expect(none).toEqual([])
  })

  it('respects excludeSlotId, orders by start, ignores other persons and events', async () => {
    const { event, person, station, base } = await setup()
    const other = await createMember(db, event)
    const s1 = await createSlot(db, { eventId: event.id, startsAt: at(base, 0), endsAt: at(base, 2) })
    const s2 = await createSlot(db, { eventId: event.id, startsAt: at(base, 1), endsAt: at(base, 3) })
    await createAssignment(db, { eventId: event.id, slotId: s2.id, personId: person.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: s1.id, personId: person.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: s1.id, personId: other.id, stationId: station.id })
    const range = { startsAt: at(base, 0), endsAt: at(base, 3) }

    const all = await findOverlappingAssignments(db, event.id, person.id, range)
    expect(all.map(r => r.slotId)).toEqual([s1.id, s2.id])
    const excl = await findOverlappingAssignments(db, event.id, person.id, range, { excludeSlotId: s1.id })
    expect(excl.map(r => r.slotId)).toEqual([s2.id])

    const event2 = await createEvent(db)
    expect(await findOverlappingAssignments(db, event2.id, person.id, range)).toEqual([])
  })
})

describe('lockStationSlots', () => {
  it('returns rows sorted and skips a floater station', async () => {
    const { event, station, base } = await setup()
    const station2 = await createStation(db, { eventId: event.id })
    const floater = await createFloaterStation(db, { eventId: event.id })
    const s1 = await createSlot(db, { eventId: event.id, startsAt: at(base, 0), endsAt: at(base, 1) })
    const s2 = await createSlot(db, { eventId: event.id, startsAt: at(base, 1), endsAt: at(base, 2) })
    for (const st of [station, station2]) {
      for (const sl of [s1, s2]) {
        await createStationSlot(db, { eventId: event.id, stationId: st.id, slotId: sl.id, required: 3 })
      }
    }
    const keys = [
      { stationId: station2.id, slotId: s2.id },
      { stationId: floater.id, slotId: s1.id },
      { stationId: station.id, slotId: s2.id },
      { stationId: station2.id, slotId: s1.id },
      { stationId: station.id, slotId: s1.id },
    ]
    const rows = await db.transaction(tx => lockStationSlots(tx, keys))
    expect(rows).toHaveLength(4)
    expect(rows.every(r => r.required === 3)).toBe(true)
    const sorted = [...rows].sort((a, b) => a.stationId.localeCompare(b.stationId) || a.slotId.localeCompare(b.slotId))
    expect(rows.map(r => [r.stationId, r.slotId])).toEqual(sorted.map(r => [r.stationId, r.slotId]))
    expect(rows.some(r => r.stationId === floater.id)).toBe(false)
    expect(await db.transaction(tx => lockStationSlots(tx, []))).toEqual([])
  })
})

describe('counts', () => {
  it('countForStationSlot and countAssignmentsFor* count correctly', async () => {
    const { event, person, station, base } = await setup()
    const p2 = await createMember(db, event)
    const station2 = await createStation(db, { eventId: event.id })
    const s1 = await createSlot(db, { eventId: event.id, startsAt: at(base, 0), endsAt: at(base, 1) })
    const s2 = await createSlot(db, { eventId: event.id, startsAt: at(base, 5), endsAt: at(base, 6) })
    await createAssignment(db, { eventId: event.id, slotId: s1.id, personId: person.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: s1.id, personId: p2.id, stationId: station2.id })
    await createAssignment(db, { eventId: event.id, slotId: s2.id, personId: person.id, stationId: station.id })

    expect(await countForStationSlot(db, event.id, station.id, s1.id)).toBe(1)
    expect(await countForStationSlot(db, event.id, station.id, s2.id)).toBe(1)
    expect(await countForStationSlot(db, event.id, station2.id, s2.id)).toBe(0)
    expect(await countAssignmentsForSlot(db, s1.id)).toBe(2)
    expect(await countAssignmentsForStation(db, station.id)).toBe(2)
    expect(await countAssignmentsForStationSlot(db, station.id, s1.id)).toBe(1)
    expect(await countAssignmentsForStationSlot(db, station2.id, s2.id)).toBe(0)
  })
})

describe('reads and writes round trip', () => {
  it('getMembership/getSlot/getStation filter by event', async () => {
    const { event, person, station, base } = await setup()
    const slot = await createSlot(db, { eventId: event.id, startsAt: at(base, 0), endsAt: at(base, 1) })
    const other = await createEvent(db)
    expect(await getMembership(db, event.id, person.id)).toMatchObject({ eventId: event.id, personId: person.id })
    expect(await getMembership(db, other.id, person.id)).toBeNull()
    expect(await getSlot(db, event.id, slot.id)).toEqual(slot)
    expect(await getSlot(db, other.id, slot.id)).toBeNull()
    expect(await getStation(db, event.id, station.id)).toEqual(station)
    expect(await getStation(db, other.id, station.id)).toBeNull()
  })

  it('insert, find, update, delete and log', async () => {
    const { event, person, station, base } = await setup()
    const station2 = await createStation(db, { eventId: event.id })
    const slot = await createSlot(db, { eventId: event.id, startsAt: at(base, 0), endsAt: at(base, 1) })

    const row = await insertAssignment(db, { eventId: event.id, slotId: slot.id, personId: person.id, stationId: station.id })
    expect(await findAssignmentOfPersonInSlot(db, event.id, person.id, slot.id)).toEqual(row)
    const updated = await updateAssignmentStation(db, event.id, row.id, station2.id)
    expect(updated?.stationId).toBe(station2.id)

    const log = await insertLog(db, {
      eventId: event.id,
      slotId: slot.id,
      personId: person.id,
      stationId: station2.id,
      previousStationId: station.id,
      action: ASSIGNMENT_ACTION.STATION_CHANGED,
      authorId: person.id,
    })
    expect(log).toMatchObject({ action: ASSIGNMENT_ACTION.STATION_CHANGED, previousStationId: station.id })

    expect(await deleteAssignment(db, event.id, row.id)).toBe(true)
    expect(await deleteAssignment(db, event.id, row.id)).toBe(false)
    expect(await findAssignmentOfPersonInSlot(db, event.id, person.id, slot.id)).toBeNull()
  })
})

describe('listConflictsForSlotTimeChange', () => {
  it('returns person and conflicting slot, empty when no overlap', async () => {
    const { event, person, station, base } = await setup()
    const moving = await createSlot(db, { eventId: event.id, name: 'Moving', startsAt: at(base, 0), endsAt: at(base, 1) })
    const fixed = await createSlot(db, { eventId: event.id, name: 'Fixed', startsAt: at(base, 3), endsAt: at(base, 5) })
    await createAssignment(db, { eventId: event.id, slotId: moving.id, personId: person.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: fixed.id, personId: person.id, stationId: station.id })

    const res = await listConflictsForSlotTimeChange(db, event.id, moving.id, at(base, 4), at(base, 6))
    expect(res).toEqual([{
      personId: person.id,
      conflict: { slotId: fixed.id, slotName: 'Fixed', startsAt: fixed.startsAt, endsAt: fixed.endsAt, stationId: station.id, stationName: 'Bar' },
    }])
    expect(await listConflictsForSlotTimeChange(db, event.id, moving.id, at(base, 5), at(base, 6))).toEqual([])
    expect(await listConflictsForSlotTimeChange(db, event.id, moving.id, at(base, 0), at(base, 2))).toEqual([])
  })
})
