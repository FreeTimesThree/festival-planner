import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { event, shift, station } from '../../server/database/schema';
import { EVENT_STATUS } from '#shared/domain';
import { createTestDb } from '../helpers/db';
import { createAssignment, createShift, createStation } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { FOREIGN, planningRoutes, planningWorld, unknownId, WRITE } from '../helpers/planning-routes';

const db = createTestDb();
let h: Awaited<ReturnType<typeof createHttpHarness>>;

beforeAll(async () => {
  h = await createHttpHarness({ db, proxyWatch: null, routes: planningRoutes });
});
afterAll(async () => {
  await h.close();
  await db.$client.end();
});

const world = () => planningWorld(db, h);
const stations = (id: string) => `/api/manager/events/${id}/stations`;
const stationPath = (id: string, stationId: string) => `${stations(id)}/${stationId}`;
const stationRows = (eventId: string) => db.select().from(station).where(eq(station.eventId, eventId));

describe('station routes: permission matrix', () => {
  it('refuses everyone but a manager or owner of the event, and changes nothing', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id, name: 'Bar' });
    const calls: [string, string, unknown?][] = [
      ['GET', stations(w.ev.id)],
      ['POST', stations(w.ev.id), { name: 'X' }],
      ['PATCH', stationPath(w.ev.id, st.id), { name: 'X' }],
      ['DELETE', stationPath(w.ev.id, st.id)],
    ];
    for (const [method, p, body] of calls) {
      for (const cookie of [w.helperToken, w.otherManagerToken, w.outsiderToken]) {
        const res = await h.request(method, p, { cookie, headers: WRITE, body });
        expect(res.status, `${method} ${p}`).toBe(403);
        expect(res.body).toEqual({ code: 'forbidden' });
      }
      expect((await h.request(method, p, { headers: WRITE, body })).status).toBe(401);
      if (method !== 'GET') {
        expect((await h.request(method, p, { cookie: w.managerToken, headers: FOREIGN, body })).status).toBe(403);
        expect((await h.request(method, p, { cookie: w.managerToken, body })).status).toBe(403);
      }
    }
    const rows = await stationRows(w.ev.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe('Bar');
    expect((await h.request('GET', stations(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });
});

describe('station routes: list, create, update, delete', () => {
  it('lists the stations of the event only', async () => {
    const w = await world();
    await createStation(db, { eventId: w.ev.id, name: 'Bar', location: 'Hall' });
    await createStation(db, { eventId: w.ev.id, name: 'Info' });
    await createStation(db, { eventId: w.otherEvent.id, name: 'Foreign' });
    const res = await h.request('GET', stations(w.ev.id), { cookie: w.managerToken });
    expect(res.status).toBe(200);
    const list = res.body as Record<string, unknown>[];
    expect(list.map(x => x.name).sort()).toEqual(['Bar', 'Info']);
    expect(list.find(x => x.name === 'Bar')).toMatchObject({ location: 'Hall', description: null });
    expect(Object.keys(list[0]!).sort()).toEqual(['description', 'id', 'location', 'name']);
  });

  it('creates (201), updates partly, clears the location with an empty string, deletes (204)', async () => {
    const w = await world();
    const c = { cookie: w.managerToken, headers: WRITE };
    const created = await h.request('POST', stations(w.ev.id), { ...c, body: { name: ' Bar ', location: 'Hall', description: 'Drinks' } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Bar', location: 'Hall', description: 'Drinks' });
    expect(Object.keys(created.body as object).sort()).toEqual(['description', 'id', 'location', 'name']);
    const { id } = created.body as { id: string };
    const patched = await h.request('PATCH', stationPath(w.ev.id, id), { ...c, body: { name: 'Bar 2', location: '' } });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name: 'Bar 2', location: null, description: 'Drinks' });
    expect((await h.request('DELETE', stationPath(w.ev.id, id), c)).status).toBe(204);
    expect(await stationRows(w.ev.id)).toHaveLength(0);
  });

  it.each([
    ['empty name', { name: '  ' }],
    ['missing name', {}],
    ['name too long', { name: 'x'.repeat(101) }],
  ])('answers 400 for create with %s', async (_l, body) => {
    const w = await world();
    const res = await h.request('POST', stations(w.ev.id), { cookie: w.managerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
    expect(await stationRows(w.ev.id)).toHaveLength(0);
  });

  it.each([
    ['empty body', {}],
    ['only unknown fields', { kind: 'floater' }],
    ['empty name', { name: ' ' }],
    ['location not a string', { location: 5 }],
  ])('answers 400 for update with %s and changes nothing', async (_l, body) => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id, name: 'Bar' });
    const res = await h.request('PATCH', stationPath(w.ev.id, st.id), { cookie: w.managerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
    expect((await stationRows(w.ev.id))[0]).toMatchObject({ name: 'Bar' });
  });

  it('refuses deleting a station with sign-ups (409 with count) and keeps it and its shifts', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const sh = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: sh.id, personId: w.helper.id });
    const res = await h.request('DELETE', stationPath(w.ev.id, st.id), { cookie: w.managerToken, headers: WRITE });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'station_has_assignments', count: 1 });
    expect(await stationRows(w.ev.id)).toHaveLength(1);
    expect(await db.select().from(shift).where(eq(shift.eventId, w.ev.id))).toHaveLength(1);
  });

  it('deletes a station without sign-ups together with its shifts (204)', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    await createShift(db, { eventId: w.ev.id, stationId: st.id });
    const res = await h.request('DELETE', stationPath(w.ev.id, st.id), { cookie: w.managerToken, headers: WRITE });
    expect(res.status).toBe(204);
    expect(await stationRows(w.ev.id)).toHaveLength(0);
    expect(await db.select().from(shift).where(eq(shift.eventId, w.ev.id))).toHaveLength(0);
  });

  it('refuses writes on an archived event (409) but still lists', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id, name: 'Bar' });
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id));
    const c = { cookie: w.ownerToken, headers: WRITE };
    for (const r of [
      await h.request('POST', stations(w.ev.id), { ...c, body: { name: 'X' } }),
      await h.request('PATCH', stationPath(w.ev.id, st.id), { ...c, body: { name: 'X' } }),
      await h.request('DELETE', stationPath(w.ev.id, st.id), c),
    ]) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ code: 'event_archived' });
    }
    expect((await stationRows(w.ev.id))).toHaveLength(1);
    expect((await h.request('GET', stations(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });

  it('answers a station of another event, an unknown id and a malformed id alike (404 not_found) and changes nothing', async () => {
    const w = await world();
    const foreign = await createStation(db, { eventId: w.otherEvent.id, name: 'Foreign' });
    const c = { cookie: w.managerToken, headers: WRITE };
    for (const id of [foreign.id, unknownId(), 'not-a-uuid']) {
      for (const r of [
        await h.request('PATCH', stationPath(w.ev.id, id), { ...c, body: { name: 'Hacked' } }),
        await h.request('DELETE', stationPath(w.ev.id, id), c),
      ]) {
        expect(r.status).toBe(404);
        expect(r.body).toEqual({ code: 'not_found' });
      }
    }
    expect((await stationRows(w.otherEvent.id))[0]!.name).toBe('Foreign');
  });
});
