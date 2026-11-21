import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { stationSlot } from '../../server/database/schema'
import { createTestDb } from '../helpers/db'
import {
  createEvent,
  createFloaterStation,
  createSlot as insertSlot,
  createStation,
  createStationSlot,
} from '../helpers/factories'
import { EVENT_STATUS } from '#shared/domain'
import { ValidationError } from '#shared/errors'
import { SlotNotFoundError } from '#modules/assignments'
import { EventArchivedError } from '#modules/events'
import { copySlot } from '#modules/slots'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const deps = () => ({ db })
const HOUR = 3_600_000

async function stationRows(slotId: string) {
  const rows = await db.select().from(stationSlot).where(eq(stationSlot.slotId, slotId))
  return rows.map(r => [r.stationId, r.required]).sort()
}

describe('copySlot', () => {
  it('copies length and name; with stations the numbers, never the floater', async () => {
    const event = await createEvent(db)
    const floater = await createFloaterStation(db, { eventId: event.id })
    const bar = await createStation(db, { eventId: event.id })
    const gate = await createStation(db, { eventId: event.id })
    const src = await insertSlot(db, { eventId: event.id, name: 'Morning', startsAt: new Date('2026-07-10T06:00:00Z'), endsAt: new Date('2026-07-10T09:30:00Z') })
    await createStationSlot(db, { eventId: event.id, stationId: bar.id, slotId: src.id, required: 3 })
    await createStationSlot(db, { eventId: event.id, stationId: gate.id, slotId: src.id, required: 1 })
    // a stray floater row (should not exist normally) must still not be duplicated
    await createStationSlot(db, { eventId: event.id, stationId: floater.id, slotId: src.id, required: 2 })

    const target = new Date('2026-07-11T06:00:00Z')
    const withStations = await copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: target, copyStations: true })
    expect(withStations.id).not.toBe(src.id)
    expect(withStations).toMatchObject({ name: 'Morning', startsAt: target, endsAt: new Date(target.getTime() + 3.5 * HOUR) })
    expect(await stationRows(withStations.id)).toEqual([[bar.id, 3], [gate.id, 1]].sort())
    // the source is untouched
    expect(await stationRows(src.id)).toHaveLength(3)

    const bare = await copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: '2026-07-12T06:00:00Z', name: 'Renamed', copyStations: false })
    expect(bare.name).toBe('Renamed')
    expect(await stationRows(bare.id)).toEqual([])
  })

  it('keeps the real duration across the March DST change (clock time of the end shifts)', async () => {
    const event = await createEvent(db)
    // 28 March 2026 20:00 to 23:00 Berlin (CET), 3 hours
    const src = await insertSlot(db, { eventId: event.id, startsAt: new Date('2026-03-28T19:00:00Z'), endsAt: new Date('2026-03-28T22:00:00Z') })
    // 29 March 2026 00:30 Berlin (CET), the clocks jump at 02:00
    const target = new Date('2026-03-28T23:30:00Z')
    const copy = await copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: target, copyStations: false })
    expect(copy.endsAt.getTime() - copy.startsAt.getTime()).toBe(3 * HOUR)
    // 00:30 CET + 3 h real time = 04:30 CEST
    expect(copy.endsAt.toISOString()).toBe('2026-03-29T02:30:00.000Z')
  })

  it('keeps the real duration across the October DST change', async () => {
    const event = await createEvent(db)
    const src = await insertSlot(db, { eventId: event.id, startsAt: new Date('2026-10-24T19:00:00Z'), endsAt: new Date('2026-10-24T22:00:00Z') })
    // 25 October 2026 00:30 Berlin (CEST), the clocks go back at 03:00
    const target = new Date('2026-10-24T22:30:00Z')
    const copy = await copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: target, copyStations: false })
    expect(copy.endsAt.getTime() - copy.startsAt.getTime()).toBe(3 * HOUR)
    // 00:30 CEST + 3 h real time = 02:30 CET
    expect(copy.endsAt.toISOString()).toBe('2026-10-25T01:30:00.000Z')
  })

  it('rejects a slot of another event as not found and creates nothing', async () => {
    const event = await createEvent(db)
    const other = await createEvent(db)
    const foreign = await insertSlot(db, { eventId: other.id })
    await expect(copySlot(deps(), { eventId: event.id, sourceSlotId: foreign.id, targetStartsAt: event.startsAt, copyStations: true })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(copySlot(deps(), { eventId: event.id, sourceSlotId: crypto.randomUUID(), targetStartsAt: event.startsAt, copyStations: true })).rejects.toBeInstanceOf(SlotNotFoundError)
  })

  it('rejects an archived event and an invalid name or date', async () => {
    const archived = await createEvent(db, { status: EVENT_STATUS.ARCHIVED })
    const s = await insertSlot(db, { eventId: archived.id })
    await expect(copySlot(deps(), { eventId: archived.id, sourceSlotId: s.id, targetStartsAt: archived.startsAt, copyStations: false })).rejects.toBeInstanceOf(EventArchivedError)

    const event = await createEvent(db)
    const src = await insertSlot(db, { eventId: event.id })
    await expect(copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: event.startsAt, name: '  ', copyStations: false })).rejects.toBeInstanceOf(ValidationError)
    await expect(copySlot(deps(), { eventId: event.id, sourceSlotId: src.id, targetStartsAt: 'nonsense', copyStations: false })).rejects.toBeInstanceOf(ValidationError)
  })
})
