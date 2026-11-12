import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { membership, person, station } from '../../server/database/schema'
import { createTestDb } from './db'
import {
  createAssignment,
  createEvent,
  createFloaterStation,
  createMember,
  createMembership,
  createPerson,
  createSlot,
  createStation,
  createStationSlot,
} from './factories'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

describe('factories return rows', () => {
  it('createPerson: UUID id, random unique emails, overrides win', async () => {
    const a = await createPerson(db)
    const b = await createPerson(db)
    expect(a.id).toMatch(UUID)
    expect(a.email).not.toBe(b.email)
    expect(a.name).toBeNull()

    const named = await createPerson(db, { name: 'Anna', email: 'anna@example.test' })
    expect(named).toMatchObject({ name: 'Anna', email: 'anna@example.test' })
  })

  it('createEvent: UUID id, ongoing, owner person only, valid window, overrides win', async () => {
    const ev = await createEvent(db)
    expect(ev.id).toMatch(UUID)
    expect(ev.status).toBe('ongoing')
    expect(ev.timezone).toBe('Europe/Berlin')
    expect(ev.startsAt.getTime()).toBeLessThan(ev.endsAt.getTime())

    const [owner] = await db.select().from(person).where(eq(person.id, ev.ownerId))
    expect(owner).toBeDefined()
    const memberships = await db.select().from(membership).where(eq(membership.eventId, ev.id))
    expect(memberships).toHaveLength(0)

    const concept = await createEvent(db, { name: 'Planung', status: 'concept' })
    expect(concept).toMatchObject({ name: 'Planung', status: 'concept' })
  })

  it('createMembership: flags default to false, overrides win', async () => {
    const ev = await createEvent(db)
    const p = await createPerson(db)
    const plain = await createMembership(db, { eventId: ev.id, personId: p.id })
    expect(plain).toMatchObject({ isManager: false, isOwner: false })

    const m = await createPerson(db)
    const manager = await createMembership(db, { eventId: ev.id, personId: m.id, isManager: true })
    expect(manager).toMatchObject({ isManager: true, isOwner: false })
  })

  it('createMember: person plus membership with flags', async () => {
    const ev = await createEvent(db)
    const helper = await createMember(db, ev)
    const manager = await createMember(db, ev, { isManager: true })
    expect(helper.id).toMatch(UUID)

    const rows = await db.select().from(membership).where(eq(membership.eventId, ev.id))
    expect(rows).toHaveLength(2)
    expect(rows.find(r => r.personId === helper.id)).toMatchObject({ isManager: false, isOwner: false })
    expect(rows.find(r => r.personId === manager.id)).toMatchObject({ isManager: true, isOwner: false })
  })

  it('createSlot: UUID id, one hour inside the event window by default, overrides win', async () => {
    const ev = await createEvent(db)
    const s = await createSlot(db, { eventId: ev.id })
    expect(s.id).toMatch(UUID)
    expect(s.endsAt.getTime() - s.startsAt.getTime()).toBe(60 * 60 * 1000)
    expect(s.startsAt.getTime()).toBeGreaterThanOrEqual(ev.startsAt.getTime())
    expect(s.endsAt.getTime()).toBeLessThanOrEqual(ev.endsAt.getTime())

    const custom = await createSlot(db, {
      eventId: ev.id,
      name: 'Aufbau',
      startsAt: new Date('2026-07-10T08:00:00Z'),
      endsAt: new Date('2026-07-10T09:30:00Z'),
    })
    expect(custom).toMatchObject({ name: 'Aufbau' })
    expect(custom.endsAt.toISOString()).toBe('2026-07-10T09:30:00.000Z')
  })

  it('createStation: UUID id, kind normal and default name by default, overrides win', async () => {
    const ev = await createEvent(db)
    const a = await createStation(db, { eventId: ev.id })
    const b = await createStation(db, { eventId: ev.id })
    expect(a.id).toMatch(UUID)
    expect(a).toMatchObject({ kind: 'normal' })
    expect(a.name).not.toBe('')
    expect(a.name).not.toBe(b.name)

    const named = await createStation(db, { eventId: ev.id, name: 'Kasse', location: 'Zelt 2' })
    expect(named).toMatchObject({ name: 'Kasse', location: 'Zelt 2', kind: 'normal' })
  })

  it('createFloaterStation: kind floater and empty name; a second one per event fails', async () => {
    const ev = await createEvent(db)
    const floater = await createFloaterStation(db, { eventId: ev.id })
    expect(floater.id).toMatch(UUID)
    expect(floater).toMatchObject({ kind: 'floater', name: '' })

    await expect(createFloaterStation(db, { eventId: ev.id }))
      .rejects.toMatchObject({ cause: { code: '23505' } })

    // another event may have its own floater
    const other = await createEvent(db)
    await expect(createFloaterStation(db, { eventId: other.id })).resolves.toMatchObject({ kind: 'floater' })
  })

  it('createStationSlot: required defaults to 2, overrides win', async () => {
    const ev = await createEvent(db)
    const s = await createStation(db, { eventId: ev.id })
    const sl = await createSlot(db, { eventId: ev.id })
    const row = await createStationSlot(db, { eventId: ev.id, stationId: s.id, slotId: sl.id })
    expect(row.required).toBe(2)

    const s2 = await createStation(db, { eventId: ev.id })
    const row2 = await createStationSlot(db, { eventId: ev.id, stationId: s2.id, slotId: sl.id, required: 5 })
    expect(row2.required).toBe(5)
  })

  it('createAssignment: UUID id, overrides are the given references', async () => {
    const ev = await createEvent(db)
    const p = await createMember(db, ev)
    const s = await createStation(db, { eventId: ev.id })
    const sl = await createSlot(db, { eventId: ev.id })
    await createStationSlot(db, { eventId: ev.id, stationId: s.id, slotId: sl.id })

    const a = await createAssignment(db, { eventId: ev.id, slotId: sl.id, personId: p.id, stationId: s.id })
    expect(a.id).toMatch(UUID)
    expect(a).toMatchObject({ eventId: ev.id, slotId: sl.id, personId: p.id, stationId: s.id })
  })

  it('a station of another event is not accepted for an assignment (composite key)', async () => {
    const ev = await createEvent(db)
    const other = await createEvent(db)
    const p = await createMember(db, ev)
    const foreignStation = await createStation(db, { eventId: other.id })
    const sl = await createSlot(db, { eventId: ev.id })
    await expect(createAssignment(db, { eventId: ev.id, slotId: sl.id, personId: p.id, stationId: foreignStation.id }))
      .rejects.toMatchObject({ cause: { code: '23503' } })
  })

  it('station rows keep their event id', async () => {
    const ev = await createEvent(db)
    const s = await createStation(db, { eventId: ev.id })
    const [row] = await db.select().from(station).where(eq(station.id, s.id))
    expect(row?.eventId).toBe(ev.id)
  })
})
