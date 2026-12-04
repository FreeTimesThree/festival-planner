import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { assignment, assignmentLog } from '../../server/database/schema';
import meGet from '../../server/api/me/index.get';
import mePatch from '../../server/api/me/index.patch';
import { EVENT_STATUS } from '#shared/domain';
import { createTestDb } from '../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { FOREIGN, helperRoutes, planningWorld, unknownId, WRITE } from '../helpers/planning-routes';

const db = createTestDb();
let h: Awaited<ReturnType<typeof createHttpHarness>>;

beforeAll(async () => {
  h = await createHttpHarness({
    db,
    proxyWatch: null,
    routes: (router) => {
      helperRoutes(router);
      router.get('/api/me', meGet);
      router.patch('/api/me', mePatch);
    },
  });
});
afterAll(async () => {
  await h.close();
  await db.$client.end();
});
// The default test event runs from 2026-07-09T22:00Z; the clock stands before every shift unless a test moves it.
beforeEach(() => {
  h.clock.now = new Date('2026-07-10T00:00:00Z');
});

const base = (id: string) => `/api/helper/events/${id}/assignments`;
const at = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);

async function setup(capacity = 2) {
  const w = await planningWorld(db, h);
  const st = await createStation(db, { eventId: w.ev.id, name: 'Bar' });
  const mk = (from: string, to: string, cap = capacity) =>
    createShift(db, { eventId: w.ev.id, stationId: st.id, startsAt: at(from), endsAt: at(to), capacity: cap });
  return { w, st, mk };
}
const signUp = (eventId: string, shiftId: string, cookie: string) =>
  h.request('POST', base(eventId), { cookie, headers: WRITE, body: { shiftId } });
const rows = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId));

describe('helper sign-up: capacity', () => {
  it('fills a shift for two and refuses the third with the counts right', async () => {
    const { w, mk } = await setup(2);
    const s = await mk('10:00', '12:00');
    const second = await createMember(db, w.ev);
    const third = await createMember(db, w.ev);
    const first = await signUp(w.ev.id, s.id, w.helperToken);
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ counts: [{ shiftId: s.id, capacity: 2, count: 1 }] });
    const sec = await signUp(w.ev.id, s.id, await h.createSessionFor(second.id));
    expect(sec.body).toEqual({ counts: [{ shiftId: s.id, capacity: 2, count: 2 }] });
    const res = await signUp(w.ev.id, s.id, await h.createSessionFor(third.id));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shift_full', capacity: 2, current: 2 });
    expect(await rows(w.ev.id)).toHaveLength(2);
  });
});

describe('helper sign-up: overlap', () => {
  it('names the conflicting shift and accepts a touching one', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '12:00');
    const b = await mk('11:00', '13:00');
    const c = await mk('12:00', '14:00');
    expect((await signUp(w.ev.id, a.id, w.helperToken)).status).toBe(201);
    const res = await signUp(w.ev.id, b.id, w.helperToken);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'overlap',
      conflict: { shiftId: a.id, stationName: 'Bar', startsAt: '2026-07-10T10:00:00.000Z', endsAt: '2026-07-10T12:00:00.000Z' },
    });
    expect((await signUp(w.ev.id, c.id, w.helperToken)).status).toBe(201);
  });
});

describe('helper routes: shift start', () => {
  it('works before the start and gives shift_started after it', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '12:00');
    const b = await mk('13:00', '14:00');
    expect((await signUp(w.ev.id, a.id, w.helperToken)).status).toBe(201);
    expect((await h.request('DELETE', `${base(w.ev.id)}/${a.id}`, { cookie: w.helperToken, headers: WRITE })).status).toBe(200);
    expect((await signUp(w.ev.id, a.id, w.helperToken)).status).toBe(201);
    h.clock.now = at('10:30');
    const late = await signUp(w.ev.id, b.id, await h.createSessionFor(w.helper.id));
    expect(late.status).toBe(201);
    const started = await signUp(w.ev.id, a.id, w.helperToken);
    expect(started.status).toBe(409);
    expect(started.body).toEqual({ code: 'shift_started' });
    const out = await h.request('DELETE', `${base(w.ev.id)}/${a.id}`, { cookie: w.helperToken, headers: WRITE });
    expect(out.status).toBe(409);
    expect(out.body).toEqual({ code: 'shift_started' });
  });
});

describe('helper sign-up: name', () => {
  it('needs a name, then works after PATCH /api/me', async () => {
    const { w, mk } = await setup();
    const s = await mk('10:00', '12:00');
    const nameless = await createMember(db, w.ev, { name: null });
    const cookie = await h.createSessionFor(nameless.id);
    const res = await signUp(w.ev.id, s.id, cookie);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'name_required' });
    expect((await h.request('PATCH', '/api/me', { cookie, headers: WRITE, body: { name: 'Anna' } })).status).toBe(200);
    expect((await signUp(w.ev.id, s.id, cookie)).status).toBe(201);
  });
});

describe('helper routes: event status', () => {
  it.each([EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED])('refuses all three routes in %s and writes nothing', async (status) => {
    const ev = await createEvent(db, { status });
    const me = await createMember(db, ev);
    const st = await createStation(db, { eventId: ev.id });
    const a = await createShift(db, { eventId: ev.id, stationId: st.id, startsAt: at('10:00'), endsAt: at('11:00') });
    const b = await createShift(db, { eventId: ev.id, stationId: st.id, startsAt: at('12:00'), endsAt: at('13:00') });
    const cookie = await h.createSessionFor(me.id);
    const calls: [string, string, unknown?][] = [
      ['POST', base(ev.id), { shiftId: a.id }],
      ['DELETE', `${base(ev.id)}/${a.id}`],
      ['POST', `${base(ev.id)}/${a.id}/move`, { toShiftId: b.id }],
    ];
    for (const [method, p, body] of calls) {
      const res = await h.request(method, p, { cookie, headers: WRITE, body });
      expect(res.status, `${method} ${p}`).toBe(409);
      expect(res.body).toEqual({ code: 'event_not_ongoing' });
    }
    expect(await rows(ev.id)).toHaveLength(0);
  });
});

describe('helper switch', () => {
  const move = (eventId: string, from: string, to: string, cookie: string) =>
    h.request('POST', `${base(eventId)}/${from}/move`, { cookie, headers: WRITE, body: { toShiftId: to } });

  it('moves to a free shift: both counts in one answer, logged', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '11:00');
    const b = await mk('12:00', '13:00');
    await signUp(w.ev.id, a.id, w.helperToken);
    const res = await move(w.ev.id, a.id, b.id, w.helperToken);
    expect(res.status).toBe(200);
    const counts = (res.body as { counts: { shiftId: string, capacity: number, count: number }[] }).counts;
    expect(counts).toHaveLength(2);
    expect(counts).toEqual(expect.arrayContaining([
      { shiftId: a.id, capacity: 2, count: 0 },
      { shiftId: b.id, capacity: 2, count: 1 },
    ]));
    expect((await rows(w.ev.id)).map(r => r.shiftId)).toEqual([b.id]);
    const log = await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, w.ev.id));
    expect(log.map(l => l.action).sort()).toEqual(['signed_up', 'station_changed']);
    expect(log.find(l => l.action === 'station_changed')).toMatchObject({ shiftId: b.id, previousShiftId: a.id, personId: w.helper.id });
  });

  it('keeps the old sign-up when the target is full', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '11:00');
    const full = await mk('12:00', '13:00', 1);
    const other = await createMember(db, w.ev);
    await createAssignment(db, { eventId: w.ev.id, shiftId: full.id, personId: other.id });
    await signUp(w.ev.id, a.id, w.helperToken);
    const res = await move(w.ev.id, a.id, full.id, w.helperToken);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shift_full' });
    expect((await rows(w.ev.id)).filter(r => r.personId === w.helper.id).map(r => r.shiftId)).toEqual([a.id]);
  });

  it('needs an existing sign-up, and a second sign-up is refused', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '11:00');
    const b = await mk('12:00', '13:00');
    const res = await move(w.ev.id, a.id, b.id, w.helperToken);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'not_signed_up' });
    const out = await h.request('DELETE', `${base(w.ev.id)}/${a.id}`, { cookie: w.helperToken, headers: WRITE });
    expect(out.body).toEqual({ code: 'not_signed_up' });
    await signUp(w.ev.id, a.id, w.helperToken);
    const twice = await signUp(w.ev.id, a.id, w.helperToken);
    expect(twice.status).toBe(409);
    expect(twice.body).toEqual({ code: 'already_signed_up' });
  });
});

describe('helper assignment routes: permissions', () => {
  it('refuses non-members, foreign events, bad ids, missing session and foreign origin', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '11:00');
    const b = await mk('12:00', '13:00');
    const calls: [string, string, unknown?][] = [
      ['POST', base(w.ev.id), { shiftId: a.id }],
      ['DELETE', `${base(w.ev.id)}/${a.id}`],
      ['POST', `${base(w.ev.id)}/${a.id}/move`, { toShiftId: b.id }],
    ];
    for (const [method, p, body] of calls) {
      for (const cookie of [w.otherManagerToken, w.outsiderToken]) {
        const res = await h.request(method, p, { cookie, headers: WRITE, body });
        expect(res.status, `${method} ${p}`).toBe(403);
        expect(res.body).toEqual({ code: 'forbidden' });
      }
      expect((await h.request(method, p, { headers: WRITE, body })).status).toBe(401);
      expect((await h.request(method, p, { cookie: w.helperToken, headers: FOREIGN, body })).status).toBe(403);
      expect((await h.request(method, p, { cookie: w.helperToken, body })).status).toBe(403);
    }
    // foreign event and malformed event id
    for (const id of [w.otherEvent.id, 'not-a-uuid', unknownId()]) {
      expect((await signUp(id, a.id, w.helperToken)).status, id).toBe(403);
    }
    // malformed and unknown shift ids look the same
    for (const bad of ['not-a-uuid', unknownId()]) {
      const up = await signUp(w.ev.id, bad, w.helperToken);
      expect([up.status, up.body]).toEqual([404, { code: 'not_found' }]);
      const del = await h.request('DELETE', `${base(w.ev.id)}/${bad}`, { cookie: w.helperToken, headers: WRITE });
      expect([del.status, del.body]).toEqual([404, { code: 'not_found' }]);
      const mv = await h.request('POST', `${base(w.ev.id)}/${a.id}/move`, { cookie: w.helperToken, headers: WRITE, body: { toShiftId: bad } });
      expect([mv.status, mv.body]).toEqual([404, { code: 'not_found' }]);
    }
    expect(await rows(w.ev.id)).toHaveLength(0);
  });

  it('lets a manager sign up as a helper', async () => {
    const { w, mk } = await setup();
    const a = await mk('10:00', '11:00');
    const res = await signUp(w.ev.id, a.id, w.managerToken);
    expect(res.status).toBe(201);
    expect(await rows(w.ev.id)).toHaveLength(1);
  });
});
