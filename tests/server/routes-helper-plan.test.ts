import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVENT_STATUS } from '#shared/domain';
import { createTestDb } from '../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { helperRoutes, planningWorld, unknownId } from '../helpers/planning-routes';

const db = createTestDb();
let h: Awaited<ReturnType<typeof createHttpHarness>>;

beforeAll(async () => {
  h = await createHttpHarness({ db, proxyWatch: null, routes: helperRoutes });
});
afterAll(async () => {
  await h.close();
  await db.$client.end();
});

const plan = (id: string) => `/api/helper/events/${id}/plan`;

describe('helper plan route: access', () => {
  it('answers members and managers with 200 and everyone else like the manager routes', async () => {
    const w = await planningWorld(db, h);
    for (const cookie of [w.helperToken, w.managerToken, w.ownerToken]) {
      expect((await h.request('GET', plan(w.ev.id), { cookie })).status).toBe(200);
    }
    const refused: [string, string][] = [
      [plan(w.ev.id), w.otherManagerToken],
      [plan(w.ev.id), w.outsiderToken],
      [plan(unknownId()), w.helperToken],
      [plan('not-a-uuid'), w.helperToken],
    ];
    for (const [p, cookie] of refused) {
      const res = await h.request('GET', p, { cookie });
      expect(res.status, p).toBe(403);
      expect(res.body).toEqual({ code: 'forbidden' });
    }
    expect((await h.request('GET', plan(w.ev.id))).status).toBe(401);
  });

  it('carries the caller flags in the event', async () => {
    const w = await planningWorld(db, h);
    const asHelper = (await h.request('GET', plan(w.ev.id), { cookie: w.helperToken })).body as { event: Record<string, unknown> };
    expect(asHelper.event).toMatchObject({ id: w.ev.id, isManager: false, isOwner: false });
    const asOwner = (await h.request('GET', plan(w.ev.id), { cookie: w.ownerToken })).body as { event: Record<string, unknown> };
    expect(asOwner.event).toMatchObject({ isManager: true, isOwner: true });
  });
});

describe('helper plan route: event status', () => {
  it('shows the event only while in concept', async () => {
    const ev = await createEvent(db, { status: EVENT_STATUS.CONCEPT });
    const me = await createMember(db, ev);
    const st = await createStation(db, { eventId: ev.id });
    const s = await createShift(db, { eventId: ev.id, stationId: st.id });
    await createAssignment(db, { eventId: ev.id, shiftId: s.id, personId: me.id });
    const res = await h.request('GET', plan(ev.id), { cookie: await h.createSessionFor(me.id) });
    expect(res.status).toBe(200);
    const body = res.body as { event: { status: string }, stations: unknown[], shifts: unknown[], mine: unknown[], mates: unknown[] };
    expect(body.event.status).toBe('concept');
    expect([body.stations, body.shifts, body.mine, body.mates]).toEqual([[], [], [], []]);
  });

  it('still delivers the data once archived', async () => {
    const ev = await createEvent(db, { status: EVENT_STATUS.ARCHIVED });
    const me = await createMember(db, ev);
    const st = await createStation(db, { eventId: ev.id });
    const s = await createShift(db, { eventId: ev.id, stationId: st.id });
    await createAssignment(db, { eventId: ev.id, shiftId: s.id, personId: me.id });
    const body = (await h.request('GET', plan(ev.id), { cookie: await h.createSessionFor(me.id) })).body as { stations: unknown[], shifts: unknown[], mine: string[] };
    expect(body.stations).toHaveLength(1);
    expect(body.shifts).toHaveLength(1);
    expect(body.mine).toEqual([s.id]);
  });
});

describe('helper plan route: content', () => {
  it('lists own shifts, mates only for them (named or null), counts and station details, and leaks no email', async () => {
    const ev = await createEvent(db);
    const me = await createMember(db, ev, { name: 'Me Myself' });
    const anna = await createMember(db, ev, { name: 'Anna' });
    const unnamed = await createMember(db, ev, { name: null });
    const stranger = await createMember(db, ev, { name: 'Stranger' });
    const st = await createStation(db, { eventId: ev.id, name: 'Bar', location: 'Hall 2', description: 'Pour drinks' });
    const mineShift = await createShift(db, { eventId: ev.id, stationId: st.id, capacity: 5 });
    const otherShift = await createShift(db, { eventId: ev.id, stationId: st.id, capacity: 5, startsAt: new Date(mineShift.startsAt.getTime() + 5 * 3_600_000), endsAt: new Date(mineShift.endsAt.getTime() + 5 * 3_600_000) });
    for (const p of [me, anna, unnamed]) {
      await createAssignment(db, { eventId: ev.id, shiftId: mineShift.id, personId: p.id });
    }
    await createAssignment(db, { eventId: ev.id, shiftId: otherShift.id, personId: stranger.id });

    const res = await h.request('GET', plan(ev.id), { cookie: await h.createSessionFor(me.id) });
    expect(res.status).toBe(200);
    const body = res.body as {
      stations: { name: string, location: string, description: string }[]
      shifts: { id: string, count: number }[]
      mine: string[]
      mates: { shiftId: string, personId: string, name: string | null }[]
    };
    expect(body.mine).toEqual([mineShift.id]);
    expect(body.stations).toMatchObject([{ name: 'Bar', location: 'Hall 2', description: 'Pour drinks' }]);
    expect(Object.fromEntries(body.shifts.map(s => [s.id, s.count]))).toEqual({ [mineShift.id]: 3, [otherShift.id]: 1 });
    expect(body.mates.every(m => m.shiftId === mineShift.id)).toBe(true);
    expect(body.mates.map(m => m.personId).sort()).toEqual([anna.id, unnamed.id].sort());
    expect(body.mates.find(m => m.personId === anna.id)?.name).toBe('Anna');
    expect(body.mates.find(m => m.personId === unnamed.id)?.name).toBeNull();

    const raw = JSON.stringify(res.body);
    for (const p of [anna, unnamed, stranger]) {
      expect(raw).not.toContain(p.email);
    }
  });

  it('has empty mine and mates for a member without sign-ups', async () => {
    const ev = await createEvent(db);
    const me = await createMember(db, ev);
    const other = await createMember(db, ev);
    const st = await createStation(db, { eventId: ev.id });
    const s = await createShift(db, { eventId: ev.id, stationId: st.id });
    await createAssignment(db, { eventId: ev.id, shiftId: s.id, personId: other.id });
    const body = (await h.request('GET', plan(ev.id), { cookie: await h.createSessionFor(me.id) })).body as { mine: unknown[], mates: unknown[], shifts: unknown[] };
    expect(body.mine).toEqual([]);
    expect(body.mates).toEqual([]);
    expect(body.shifts).toHaveLength(1);
  });
});
