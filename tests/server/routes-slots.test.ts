import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { event, slot, stationSlot } from '../../server/database/schema'
import { EVENT_STATUS } from '#shared/domain'
import { createTestDb } from '../helpers/db'
import { createAssignment, createFloaterStation, createSlot, createStation, createStationSlot } from '../helpers/factories'
import { createHttpHarness } from '../helpers/http'
import { FOREIGN, planningRoutes, planningWorld, unknownId, WRITE } from '../helpers/planning-routes'

const db = createTestDb()
let h: Awaited<ReturnType<typeof createHttpHarness>>

beforeAll(async () => {
  h = await createHttpHarness({ db, proxyWatch: null, routes: planningRoutes })
})
afterAll(async () => {
  await h.close()
  await db.$client.end()
})

const world = () => planningWorld(db, h)
const slots = (id: string) => `/api/manager/events/${id}/slots`
const slotPath = (id: string, slotId: string) => `${slots(id)}/${slotId}`
const stationsOf = (id: string, slotId: string) => `${slotPath(id, slotId)}/stations`
const slotRows = (eventId: string) => db.select().from(slot).where(eq(slot.eventId, eventId))
const times = { startsAt: '2026-07-10T08:00:00Z', endsAt: '2026-07-10T12:00:00Z' }

describe('slot routes: permission matrix', () => {
  it('refuses everyone but a manager or owner of the event, and changes nothing', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const calls: [string, string, unknown?][] = [
      ['GET', slots(w.ev.id)],
      ['POST', slots(w.ev.id), { name: 'X', ...times }],
      ['PATCH', slotPath(w.ev.id, s.id), { name: 'X' }],
      ['DELETE', slotPath(w.ev.id, s.id)],
      ['POST', `${slotPath(w.ev.id, s.id)}/copy`, { targetStartsAt: times.startsAt }],
      ['GET', stationsOf(w.ev.id, s.id)],
      ['POST', stationsOf(w.ev.id, s.id), { newStation: { name: 'N' }, required: 1 }],
    ]
    for (const [method, p, body] of calls) {
      for (const cookie of [w.helperToken, w.otherManagerToken, w.outsiderToken]) {
        const res = await h.request(method, p, { cookie, headers: WRITE, body })
        expect(res.status, `${method} ${p}`).toBe(403)
        expect(res.body).toEqual({ code: 'forbidden' })
      }
      expect((await h.request(method, p, { headers: WRITE, body })).status, `${method} ${p}`).toBe(401)
      if (method !== 'GET') {
        expect((await h.request(method, p, { cookie: w.managerToken, headers: FOREIGN, body })).status).toBe(403)
        expect((await h.request(method, p, { cookie: w.managerToken, body })).status).toBe(403)
      }
    }
    const rows = await slotRows(w.ev.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.name).toBe(s.name)
    expect((await h.request('GET', slots(w.ev.id), { cookie: w.ownerToken })).status).toBe(200)
  })
})

describe('slot routes: list, create, update, delete', () => {
  it('lists the shifts of the event only, with phase and ISO times', async () => {
    const w = await world()
    await createSlot(db, { eventId: w.ev.id, name: 'Early', startsAt: new Date('2026-07-08T08:00:00Z'), endsAt: new Date('2026-07-08T10:00:00Z') })
    await createSlot(db, { eventId: w.ev.id, name: 'Main' })
    await createSlot(db, { eventId: w.otherEvent.id, name: 'Foreign' })
    const res = await h.request('GET', slots(w.ev.id), { cookie: w.managerToken })
    expect(res.status).toBe(200)
    const list = res.body as { name: string, phase: string, startsAt: string }[]
    expect(list.map(s => [s.name, s.phase])).toEqual([['Early', 'setup'], ['Main', 'event']])
    expect(list[0]!.startsAt).toBe('2026-07-08T08:00:00.000Z')
    expect(Object.keys(list[0]!).sort()).toEqual(['endsAt', 'id', 'name', 'phase', 'startsAt'])
  })

  it('creates a shift (201), updates it partly and deletes it (204)', async () => {
    const w = await world()
    const created = await h.request('POST', slots(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { name: '  Morning ', ...times } })
    expect(created.status).toBe(201)
    const { id } = created.body as { id: string }
    expect(created.body).toMatchObject({ name: 'Morning', startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T12:00:00.000Z' })
    const patched = await h.request('PATCH', slotPath(w.ev.id, id), { cookie: w.managerToken, headers: WRITE, body: { endsAt: '2026-07-10T13:00:00Z' } })
    expect(patched.status).toBe(200)
    expect(patched.body).toMatchObject({ name: 'Morning', endsAt: '2026-07-10T13:00:00.000Z' })
    const del = await h.request('DELETE', slotPath(w.ev.id, id), { cookie: w.managerToken, headers: WRITE })
    expect(del.status).toBe(204)
    expect(await slotRows(w.ev.id)).toHaveLength(0)
  })

  it.each([
    ['empty name', { name: ' ', ...times }],
    ['missing times', { name: 'X' }],
    ['end before start', { name: 'X', startsAt: times.endsAt, endsAt: times.startsAt }],
    ['bad date', { name: 'X', startsAt: 'noon', endsAt: times.endsAt }],
    ['start in the year 0227 (typo)', { name: 'X', startsAt: '0227-04-19T22:00:00Z', endsAt: times.endsAt }],
  ])('answers 400 for create with %s', async (_l, body) => {
    const w = await world()
    const res = await h.request('POST', slots(w.ev.id), { cookie: w.managerToken, headers: WRITE, body })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'validation_error' })
    expect(await slotRows(w.ev.id)).toHaveLength(0)
  })

  it.each([
    ['empty body', {}],
    ['only unknown fields', { eventId: unknownId() }],
    ['empty name', { name: '' }],
    ['end before the stored start', { endsAt: '2000-01-01T00:00:00Z' }],
  ])('answers 400 for update with %s and changes nothing', async (_l, body) => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const res = await h.request('PATCH', slotPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE, body })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'validation_error' })
    expect((await slotRows(w.ev.id))[0]).toMatchObject({ name: s.name, endsAt: s.endsAt })
  })

  it('refuses a time change that would overlap a signed-up helper (409, count only)', async () => {
    const w = await world()
    const a = await createSlot(db, { eventId: w.ev.id, startsAt: new Date('2026-07-10T08:00:00Z'), endsAt: new Date('2026-07-10T10:00:00Z') })
    const b = await createSlot(db, { eventId: w.ev.id, startsAt: new Date('2026-07-10T11:00:00Z'), endsAt: new Date('2026-07-10T12:00:00Z') })
    const st = await createStation(db, { eventId: w.ev.id })
    for (const s of [a, b]) {
      await createStationSlot(db, { eventId: w.ev.id, stationId: st.id, slotId: s.id })
      await createAssignment(db, { eventId: w.ev.id, slotId: s.id, personId: w.helper.id, stationId: st.id })
    }
    const res = await h.request('PATCH', slotPath(w.ev.id, a.id), { cookie: w.managerToken, headers: WRITE, body: { endsAt: '2026-07-10T11:30:00Z' } })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ code: 'slot_change_conflict', conflictCount: 1 })
  })

  it('refuses deleting a shift with assignments (409) and keeps it', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const st = await createStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: st.id, slotId: s.id })
    await createAssignment(db, { eventId: w.ev.id, slotId: s.id, personId: w.helper.id, stationId: st.id })
    const res = await h.request('DELETE', slotPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ code: 'slot_has_assignments' })
    expect(await slotRows(w.ev.id)).toHaveLength(1)
  })

  it('refuses writes on an archived event (409) but still lists', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id))
    const c = { cookie: w.ownerToken, headers: WRITE }
    const results = [
      await h.request('POST', slots(w.ev.id), { ...c, body: { name: 'X', ...times } }),
      await h.request('PATCH', slotPath(w.ev.id, s.id), { ...c, body: { name: 'X' } }),
      await h.request('DELETE', slotPath(w.ev.id, s.id), c),
      await h.request('POST', `${slotPath(w.ev.id, s.id)}/copy`, { ...c, body: { targetStartsAt: times.startsAt } }),
    ]
    for (const r of results) {
      expect(r.status).toBe(409)
      expect(r.body).toEqual({ code: 'event_archived' })
    }
    expect(await slotRows(w.ev.id)).toHaveLength(1)
    expect((await h.request('GET', slots(w.ev.id), { cookie: w.ownerToken })).status).toBe(200)
  })
})

describe('slot routes: cross-event and unknown ids', () => {
  it('answers a slot of another event, an unknown id and a malformed id alike (404 not_found) and changes nothing', async () => {
    const w = await world()
    const foreign = await createSlot(db, { eventId: w.otherEvent.id, name: 'Foreign' })
    const st = await createStation(db, { eventId: w.ev.id })
    const c = { cookie: w.managerToken, headers: WRITE }
    for (const id of [foreign.id, unknownId(), 'not-a-uuid']) {
      const calls = [
        await h.request('PATCH', slotPath(w.ev.id, id), { ...c, body: { name: 'Hacked' } }),
        await h.request('DELETE', slotPath(w.ev.id, id), c),
        await h.request('POST', `${slotPath(w.ev.id, id)}/copy`, { ...c, body: { targetStartsAt: times.startsAt, copyStations: true } }),
        await h.request('GET', stationsOf(w.ev.id, id), { cookie: w.managerToken }),
        await h.request('POST', stationsOf(w.ev.id, id), { ...c, body: { stationId: st.id, required: 1 } }),
        await h.request('PUT', `${stationsOf(w.ev.id, id)}/${st.id}`, { ...c, body: { required: 1 } }),
        await h.request('DELETE', `${stationsOf(w.ev.id, id)}/${st.id}`, c),
      ]
      for (const r of calls) {
        expect(r.status).toBe(404)
        expect(r.body).toEqual({ code: 'not_found' })
      }
    }
    expect(await slotRows(w.ev.id)).toHaveLength(0)
    expect((await slotRows(w.otherEvent.id))[0]!.name).toBe('Foreign')
    expect(await db.select().from(stationSlot).where(eq(stationSlot.eventId, w.ev.id))).toHaveLength(0)
  })
})

describe('POST slots/[slotId]/copy', () => {
  async function source() {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id, name: 'Source', startsAt: new Date('2026-07-10T08:00:00Z'), endsAt: new Date('2026-07-10T12:00:00Z') })
    const a = await createStation(db, { eventId: w.ev.id })
    await createFloaterStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id, required: 3 })
    return { w, s, a }
  }

  it('without copyStations copies name and length only', async () => {
    const { w, s } = await source()
    const res = await h.request('POST', `${slotPath(w.ev.id, s.id)}/copy`, { cookie: w.managerToken, headers: WRITE, body: { targetStartsAt: '2026-07-11T08:00:00Z' } })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ name: 'Source', startsAt: '2026-07-11T08:00:00.000Z', endsAt: '2026-07-11T12:00:00.000Z' })
    const copyId = (res.body as { id: string }).id
    expect(copyId).not.toBe(s.id)
    expect(await db.select().from(stationSlot).where(eq(stationSlot.slotId, copyId))).toHaveLength(0)
  })

  it('with copyStations copies the staffing numbers, and takes a new name', async () => {
    const { w, s, a } = await source()
    const res = await h.request('POST', `${slotPath(w.ev.id, s.id)}/copy`, {
      cookie: w.managerToken, headers: WRITE, body: { targetStartsAt: '2026-07-11T08:00:00Z', name: 'Copy', copyStations: true },
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ name: 'Copy' })
    const rows = await db.select().from(stationSlot).where(eq(stationSlot.slotId, (res.body as { id: string }).id))
    expect(rows.map(r => [r.stationId, r.required])).toEqual([[a.id, 3]])
  })

  it.each([
    ['missing target', {}],
    ['bad target', { targetStartsAt: 'next week' }],
    ['copyStations not a boolean', { targetStartsAt: '2026-07-11T08:00:00Z', copyStations: 'yes' }],
    ['empty name', { targetStartsAt: '2026-07-11T08:00:00Z', name: ' ' }],
  ])('answers 400 for %s and copies nothing', async (_l, body) => {
    const { w, s } = await source()
    const res = await h.request('POST', `${slotPath(w.ev.id, s.id)}/copy`, { cookie: w.managerToken, headers: WRITE, body })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'validation_error' })
    expect(await slotRows(w.ev.id)).toHaveLength(1)
  })
})

describe('slot stations routes', () => {
  it('lists the stations of the shift with numbers and counts, the floater apart, no personal data', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id, name: 'Bar' })
    await createStation(db, { eventId: w.ev.id, name: 'Not in shift' })
    const fl = await createFloaterStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id, required: 4 })
    await createAssignment(db, { eventId: w.ev.id, slotId: s.id, personId: w.helper.id, stationId: a.id })
    const res = await h.request('GET', stationsOf(w.ev.id, s.id), { cookie: w.managerToken })
    expect(res.status).toBe(200)
    const body = res.body as { stations: Record<string, unknown>[], floater: Record<string, unknown> | null }
    expect(body.stations).toHaveLength(1)
    expect(body.stations[0]).toMatchObject({ id: a.id, name: 'Bar', kind: 'normal', required: 4, assignmentCount: 1 })
    expect(Object.keys(body.stations[0]!).sort()).toEqual(['assignmentCount', 'description', 'id', 'kind', 'location', 'name', 'required'])
    expect(body.floater).toMatchObject({ id: fl.id, kind: 'floater', required: null, assignmentCount: 0 })
  })

  it('adds an existing station, then a new one, and sets and removes numbers', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id, name: 'Bar' })
    const c = { cookie: w.managerToken, headers: WRITE }
    const addExisting = await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { stationId: a.id, required: 2 } })
    expect(addExisting.status).toBe(201)
    expect(addExisting.body).toMatchObject({ id: a.id, required: 2, assignmentCount: 0 })
    const addNew = await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { newStation: { name: 'Gate', location: 'North' }, required: 5 } })
    expect(addNew.status).toBe(201)
    expect(addNew.body).toMatchObject({ name: 'Gate', location: 'North', required: 5 })
    const newId = (addNew.body as { id: string }).id
    const put = await h.request('PUT', `${stationsOf(w.ev.id, s.id)}/${newId}`, { ...c, body: { required: 7 } })
    expect(put.status).toBe(200)
    expect(put.body).toMatchObject({ id: newId, required: 7 })
    const del = await h.request('DELETE', `${stationsOf(w.ev.id, s.id)}/${newId}`, c)
    expect(del.status).toBe(204)
    const rows = await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id))
    expect(rows.map(r => r.stationId)).toEqual([a.id])
  })

  it.each([
    ['both stationId and newStation', (id: string) => ({ stationId: id, newStation: { name: 'N' }, required: 1 }), 'station_selection_invalid'],
    ['neither', () => ({ required: 1 }), 'station_selection_invalid'],
    ['required zero', (id: string) => ({ stationId: id, required: 0 }), 'validation_error'],
    ['required fractional', (id: string) => ({ stationId: id, required: 1.5 }), 'validation_error'],
    ['required missing', (id: string) => ({ stationId: id }), 'validation_error'],
    ['new station without name', () => ({ newStation: { name: ' ' }, required: 1 }), 'validation_error'],
  ])('answers 400 for add with %s and creates nothing', async (_l, make, code) => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id })
    const res = await h.request('POST', stationsOf(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE, body: make(a.id) })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code })
    expect(await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id))).toHaveLength(0)
  })

  it('answers 400 for set required with a bad number', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id, required: 2 })
    for (const body of [{ required: 0 }, {}, { required: 'many' }]) {
      const res = await h.request('PUT', `${stationsOf(w.ev.id, s.id)}/${a.id}`, { cookie: w.managerToken, headers: WRITE, body })
      expect(res.status).toBe(400)
    }
  })

  it('refuses the floater as a staffed station (409) and a station of another event (404)', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const fl = await createFloaterStation(db, { eventId: w.ev.id })
    const foreign = await createStation(db, { eventId: w.otherEvent.id })
    const c = { cookie: w.managerToken, headers: WRITE }
    const addFloater = await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { stationId: fl.id, required: 1 } })
    expect(addFloater.status).toBe(409)
    expect(addFloater.body).toEqual({ code: 'floater_has_no_staffing' })
    const putFloater = await h.request('PUT', `${stationsOf(w.ev.id, s.id)}/${fl.id}`, { ...c, body: { required: 1 } })
    expect(putFloater.status).toBe(409)
    for (const r of [
      await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { stationId: foreign.id, required: 1 } }),
      await h.request('PUT', `${stationsOf(w.ev.id, s.id)}/${foreign.id}`, { ...c, body: { required: 1 } }),
      await h.request('DELETE', `${stationsOf(w.ev.id, s.id)}/${foreign.id}`, c),
      await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { stationId: 'not-a-uuid', required: 1 } }),
    ]) {
      expect(r.status).toBe(404)
      expect(r.body).toEqual({ code: 'not_found' })
    }
    expect(await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id))).toHaveLength(0)
  })

  it('refuses removing a station from a shift with assignments (409) and keeps it', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id })
    await createAssignment(db, { eventId: w.ev.id, slotId: s.id, personId: w.helper.id, stationId: a.id })
    const res = await h.request('DELETE', `${stationsOf(w.ev.id, s.id)}/${a.id}`, { cookie: w.managerToken, headers: WRITE })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ code: 'station_slot_has_assignments' })
    expect(await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id))).toHaveLength(1)
  })

  it('refuses station writes in a shift on an archived event (409)', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id, required: 2 })
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id))
    const c = { cookie: w.ownerToken, headers: WRITE }
    for (const r of [
      await h.request('POST', stationsOf(w.ev.id, s.id), { ...c, body: { newStation: { name: 'N' }, required: 1 } }),
      await h.request('PUT', `${stationsOf(w.ev.id, s.id)}/${a.id}`, { ...c, body: { required: 9 } }),
      await h.request('DELETE', `${stationsOf(w.ev.id, s.id)}/${a.id}`, c),
    ]) {
      expect(r.status).toBe(409)
      expect(r.body).toEqual({ code: 'event_archived' })
    }
    expect((await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id)))[0]!.required).toBe(2)
  })

  it('refuses set required and remove for wrong roles (403) and without session (401)', async () => {
    const w = await world()
    const s = await createSlot(db, { eventId: w.ev.id })
    const a = await createStation(db, { eventId: w.ev.id })
    await createStationSlot(db, { eventId: w.ev.id, stationId: a.id, slotId: s.id, required: 2 })
    const p = `${stationsOf(w.ev.id, s.id)}/${a.id}`
    for (const cookie of [w.helperToken, w.otherManagerToken, w.outsiderToken]) {
      expect((await h.request('PUT', p, { cookie, headers: WRITE, body: { required: 9 } })).status).toBe(403)
      expect((await h.request('DELETE', p, { cookie, headers: WRITE })).status).toBe(403)
    }
    expect((await h.request('PUT', p, { headers: WRITE, body: { required: 9 } })).status).toBe(401)
    expect((await h.request('DELETE', p, { cookie: w.managerToken, headers: FOREIGN })).status).toBe(403)
    expect((await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id)))[0]!.required).toBe(2)
  })
})
