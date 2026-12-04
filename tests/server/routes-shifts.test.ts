import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { event, shift } from '../../server/database/schema';
import { EVENT_STATUS } from '#shared/domain';
import { createTestDb } from '../helpers/db';
import { createAssignment, createMember, createShift, createStation } from '../helpers/factories';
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
const shifts = (id: string) => `/api/manager/events/${id}/shifts`;
const shiftPath = (id: string, shiftId: string) => `${shifts(id)}/${shiftId}`;
const shiftRows = (eventId: string) => db.select().from(shift).where(eq(shift.eventId, eventId));
// the default test event runs from 2026-07-09T22:00Z to 2026-07-13T22:00Z
const times = { startsAt: '2026-07-10T08:00:00Z', endsAt: '2026-07-10T12:00:00Z' };

describe('shift routes: permission matrix', () => {
  it('refuses everyone but a manager or owner of the event, and changes nothing', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id, capacity: 3 });
    const calls: [string, string, unknown?][] = [
      ['GET', shifts(w.ev.id)],
      ['POST', shifts(w.ev.id), { stationId: st.id, ...times, capacity: 2 }],
      ['PATCH', shiftPath(w.ev.id, s.id), { capacity: 5 }],
      ['DELETE', shiftPath(w.ev.id, s.id)],
    ];
    for (const [method, p, body] of calls) {
      for (const cookie of [w.helperToken, w.otherManagerToken, w.outsiderToken]) {
        const res = await h.request(method, p, { cookie, headers: WRITE, body });
        expect(res.status, `${method} ${p}`).toBe(403);
        expect(res.body).toEqual({ code: 'forbidden' });
      }
      expect((await h.request(method, p, { headers: WRITE, body })).status, `${method} ${p}`).toBe(401);
      if (method !== 'GET') {
        expect((await h.request(method, p, { cookie: w.managerToken, headers: FOREIGN, body })).status).toBe(403);
        expect((await h.request(method, p, { cookie: w.managerToken, body })).status).toBe(403);
      }
    }
    const rows = await shiftRows(w.ev.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.capacity).toBe(3);
    expect((await h.request('GET', shifts(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });
});

describe('shift routes: create and list', () => {
  it('creates (201) and lists with count and phase, only the shifts of the event', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const foreignStation = await createStation(db, { eventId: w.otherEvent.id });
    await createShift(db, { eventId: w.otherEvent.id, stationId: foreignStation.id });
    const c = { cookie: w.managerToken, headers: WRITE };
    const created = await h.request('POST', shifts(w.ev.id), { ...c, body: { stationId: st.id, ...times, capacity: 3 } });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      stationId: st.id,
      startsAt: '2026-07-10T08:00:00.000Z',
      endsAt: '2026-07-10T12:00:00.000Z',
      capacity: 3,
      count: 0,
      phase: 'event',
    });
    const { id } = created.body as { id: string };
    await createAssignment(db, { eventId: w.ev.id, shiftId: id, personId: w.helper.id });
    const list = await h.request('GET', shifts(w.ev.id), { cookie: w.managerToken });
    expect(list.status).toBe(200);
    expect(list.body).toEqual([expect.objectContaining({ id, count: 1, capacity: 3, phase: 'event' })]);
  });

  it('derives setup, event and teardown from the event window', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const c = { cookie: w.managerToken, headers: WRITE };
    const phaseOf = async (startsAt: string, endsAt: string) =>
      ((await h.request('POST', shifts(w.ev.id), { ...c, body: { stationId: st.id, startsAt, endsAt, capacity: 1 } })).body as { phase: string }).phase;
    expect(await phaseOf('2026-07-08T08:00:00Z', '2026-07-08T10:00:00Z')).toBe('setup');
    expect(await phaseOf('2026-07-11T08:00:00Z', '2026-07-11T10:00:00Z')).toBe('event');
    expect(await phaseOf('2026-07-14T08:00:00Z', '2026-07-14T10:00:00Z')).toBe('teardown');
  });

  it('accepts a shift across midnight and lists it', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const res = await h.request('POST', shifts(w.ev.id), {
      cookie: w.managerToken,
      headers: WRITE,
      body: { stationId: st.id, startsAt: '2026-07-10T20:00:00Z', endsAt: '2026-07-11T02:00:00Z', capacity: 2 },
    });
    expect(res.status).toBe(201);
    expect(await shiftRows(w.ev.id)).toHaveLength(1);
  });

  it.each([
    ['end before start', { startsAt: '2026-07-10T12:00:00Z', endsAt: '2026-07-10T08:00:00Z', capacity: 2 }],
    ['end equal to start', { startsAt: '2026-07-10T12:00:00Z', endsAt: '2026-07-10T12:00:00Z', capacity: 2 }],
    ['capacity 0', { ...times, capacity: 0 }],
    ['capacity not an integer', { ...times, capacity: 1.5 }],
    ['before the year 2000', { startsAt: '1999-12-31T08:00:00Z', endsAt: '1999-12-31T10:00:00Z', capacity: 1 }],
    ['after the year 2100', { startsAt: '2101-01-01T08:00:00Z', endsAt: '2101-01-01T10:00:00Z', capacity: 1 }],
    ['malformed date', { startsAt: 'tomorrow', endsAt: times.endsAt, capacity: 1 }],
    ['missing capacity', { ...times }],
  ])('answers 400 for create with %s', async (_l, fields) => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const res = await h.request('POST', shifts(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { stationId: st.id, ...fields } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
    expect(await shiftRows(w.ev.id)).toHaveLength(0);
  });

  it('answers 400 for a missing or malformed station id', async () => {
    const w = await world();
    for (const body of [{ ...times, capacity: 1 }, { stationId: 'nope', ...times, capacity: 1 }]) {
      const res = await h.request('POST', shifts(w.ev.id), { cookie: w.managerToken, headers: WRITE, body });
      expect(res.status).toBe(400);
    }
  });

  it('refuses a station of another event and an unknown station (404 not_found)', async () => {
    const w = await world();
    const foreign = await createStation(db, { eventId: w.otherEvent.id });
    for (const stationId of [foreign.id, unknownId()]) {
      const res = await h.request('POST', shifts(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { stationId, ...times, capacity: 1 } });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ code: 'not_found' });
    }
    expect(await shiftRows(w.ev.id)).toHaveLength(0);
  });
});

describe('shift routes: update', () => {
  it('changes times and capacity and answers the full DTO', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id, capacity: 3 });
    await createAssignment(db, { eventId: w.ev.id, shiftId: s.id, personId: w.helper.id });
    const res = await h.request('PATCH', shiftPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE, body: { capacity: 5, endsAt: '2026-07-11T10:00:00Z' } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: s.id, stationId: st.id, capacity: 5, count: 1, endsAt: '2026-07-11T10:00:00.000Z' });
  });

  it('rejects lowering the capacity below the sign-ups (409 with count) and allows it down to the count', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id, capacity: 5 });
    for (const _ of [1, 2, 3]) {
      const p = await createMember(db, w.ev);
      await createAssignment(db, { eventId: w.ev.id, shiftId: s.id, personId: p.id });
    }
    const c = { cookie: w.managerToken, headers: WRITE };
    const low = await h.request('PATCH', shiftPath(w.ev.id, s.id), { ...c, body: { capacity: 2 } });
    expect(low.status).toBe(409);
    expect(low.body).toEqual({ code: 'shift_capacity_below_assignments', count: 3 });
    expect((await shiftRows(w.ev.id))[0]!.capacity).toBe(5);
    const ok = await h.request('PATCH', shiftPath(w.ev.id, s.id), { ...c, body: { capacity: 3 } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ capacity: 3, count: 3 });
  });

  it('rejects a time change that makes a signed-up helper overlap another shift (409 with conflictCount)', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const a = await createShift(db, { eventId: w.ev.id, stationId: st.id, startsAt: new Date('2026-07-10T08:00:00Z'), endsAt: new Date('2026-07-10T10:00:00Z') });
    const b = await createShift(db, { eventId: w.ev.id, stationId: st.id, startsAt: new Date('2026-07-10T10:00:00Z'), endsAt: new Date('2026-07-10T12:00:00Z') });
    await createAssignment(db, { eventId: w.ev.id, shiftId: a.id, personId: w.helper.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: b.id, personId: w.helper.id });
    const res = await h.request('PATCH', shiftPath(w.ev.id, a.id), { cookie: w.managerToken, headers: WRITE, body: { endsAt: '2026-07-10T11:00:00Z' } });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'shift_change_conflict', conflictCount: 1 });
  });

  it.each([
    ['empty body', {}],
    ['station change', { stationId: unknownId() }],
    ['station change next to a valid field', { capacity: 2, stationId: unknownId() }],
    ['capacity 0', { capacity: 0 }],
    ['end before the stored start', { endsAt: '2026-07-01T00:00:00Z' }],
  ])('answers 400 for update with %s and changes nothing', async (_l, body) => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id, capacity: 3 });
    const res = await h.request('PATCH', shiftPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
    expect((await shiftRows(w.ev.id))[0]).toMatchObject({ stationId: st.id, capacity: 3 });
  });
});

describe('shift routes: delete', () => {
  it('deletes a shift without sign-ups (204)', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    expect((await h.request('DELETE', shiftPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE })).status).toBe(204);
    expect(await shiftRows(w.ev.id)).toHaveLength(0);
  });

  it('refuses deleting a shift with sign-ups (409 with count) and keeps it', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: s.id, personId: w.helper.id });
    const res = await h.request('DELETE', shiftPath(w.ev.id, s.id), { cookie: w.managerToken, headers: WRITE });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'shift_has_assignments', count: 1 });
    expect(await shiftRows(w.ev.id)).toHaveLength(1);
  });
});

describe('shift routes: other events and archived events', () => {
  it('answers a shift of another event, an unknown id and a malformed id alike (404 not_found) and changes nothing', async () => {
    const w = await world();
    const foreignStation = await createStation(db, { eventId: w.otherEvent.id });
    const foreign = await createShift(db, { eventId: w.otherEvent.id, stationId: foreignStation.id, capacity: 4 });
    const c = { cookie: w.managerToken, headers: WRITE };
    for (const id of [foreign.id, unknownId(), 'not-a-uuid']) {
      for (const r of [
        await h.request('PATCH', shiftPath(w.ev.id, id), { ...c, body: { capacity: 9 } }),
        await h.request('DELETE', shiftPath(w.ev.id, id), c),
      ]) {
        expect(r.status).toBe(404);
        expect(r.body).toEqual({ code: 'not_found' });
      }
    }
    expect((await shiftRows(w.otherEvent.id))[0]!.capacity).toBe(4);
  });

  it('does not let a manager of another event touch this event, and does not tell whether it exists', async () => {
    const w = await world();
    const res = await h.request('GET', shifts(unknownId()), { cookie: w.managerToken });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: 'forbidden' });
  });

  it('refuses writes on an archived event (409) but still lists', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const s = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id));
    const c = { cookie: w.ownerToken, headers: WRITE };
    for (const r of [
      await h.request('POST', shifts(w.ev.id), { ...c, body: { stationId: st.id, ...times, capacity: 1 } }),
      await h.request('PATCH', shiftPath(w.ev.id, s.id), { ...c, body: { capacity: 1 } }),
      await h.request('DELETE', shiftPath(w.ev.id, s.id), c),
    ]) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ code: 'event_archived' });
    }
    expect(await shiftRows(w.ev.id)).toHaveLength(1);
    expect((await h.request('GET', shifts(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });
});
