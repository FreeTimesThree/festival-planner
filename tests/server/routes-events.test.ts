import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { event, membership, ownerAllowlist, station } from '../../server/database/schema';
import { EVENT_STATUS } from '#shared/domain';
import meEventsGet from '../../server/api/me/events/index.get';
import meEventsPost from '../../server/api/me/events/index.post';
import managerEventGet from '../../server/api/manager/events/[eventId]/index.get';
import managerEventPatch from '../../server/api/manager/events/[eventId]/index.patch';
import ownerStatusPost from '../../server/api/owner/events/[eventId]/status.post';
import { createTestDb } from '../helpers/db';
import { createAssignment, createEvent, createMember, createPerson, createShift, createStation } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';

const db = createTestDb();
const WRITE = { origin: 'http://localhost:3000' };
const FOREIGN = { origin: 'https://evil.example' };

let h: Awaited<ReturnType<typeof createHttpHarness>>;

beforeAll(async () => {
  h = await createHttpHarness({
    db,
    proxyWatch: null,
    routes: (router) => {
      router.get('/api/me/events', meEventsGet);
      router.post('/api/me/events', meEventsPost);
      router.get('/api/manager/events/:eventId', managerEventGet);
      router.patch('/api/manager/events/:eventId', managerEventPatch);
      router.post('/api/owner/events/:eventId/status', ownerStatusPost);
    },
  });
});

// The fixtures use days in July 2026; the harness clock starts in the real present, so move it before them.
const BEFORE_EVENT = new Date('2026-06-01T10:00:00Z');
beforeEach(() => {
  h.clock.now = BEFORE_EVENT;
});

afterAll(async () => {
  await h.close();
  await db.$client.end();
});

async function world() {
  const ev = await createEvent(db);
  const owner = await createMember(db, ev, { isManager: true, isOwner: true });
  const manager = await createMember(db, ev, { isManager: true });
  const helper = await createMember(db, ev);
  const outsider = await createPerson(db);
  const otherEvent = await createEvent(db);
  const otherManager = await createMember(db, otherEvent, { isManager: true });
  const t = (p: { id: string }) => h.createSessionFor(p.id);
  return {
    ev, otherEvent, owner, manager, helper, outsider,
    ownerToken: await t(owner), managerToken: await t(manager), helperToken: await t(helper),
    outsiderToken: await t(outsider), otherManagerToken: await t(otherManager),
  };
}

async function allowlisted() {
  const p = await createPerson(db);
  await db.insert(ownerAllowlist).values({ email: p.email.toLowerCase() });
  return { person: p, token: await h.createSessionFor(p.id) };
}

const validCreate = (overrides: Record<string, unknown> = {}) => ({
  name: 'Bike Festival',
  startsAt: '2026-07-09T22:00:00Z',
  endsAt: '2026-07-13T22:00:00Z',
  locales: ['de', 'en'],
  defaultLocale: 'de',
  ...overrides,
});
const path = (id: string) => `/api/manager/events/${id}`;
const statusPath = (id: string) => `/api/owner/events/${id}/status`;

describe('GET /api/me/events', () => {
  it('lists only the caller\'s events with the caller\'s flags and no owner or member data', async () => {
    const w = await world();
    const res = await h.request('GET', '/api/me/events', { cookie: w.managerToken });
    expect(res.status).toBe(200);
    const list = res.body as Record<string, unknown>[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: w.ev.id, name: w.ev.name, isManager: true, isOwner: false });
    expect(Object.keys(list[0]!).sort()).toEqual(
      ['defaultLocale', 'endsAt', 'id', 'isManager', 'isOwner', 'locales', 'name', 'startsAt', 'status', 'timezone']);
    const helperList = (await h.request('GET', '/api/me/events', { cookie: w.helperToken })).body as { isManager: boolean }[];
    expect(helperList[0]!.isManager).toBe(false);
    expect((await h.request('GET', '/api/me/events', { cookie: w.outsiderToken })).body).toEqual([]);
  });

  it('refuses without a session (401)', async () => {
    expect((await h.request('GET', '/api/me/events')).status).toBe(401);
  });
});

describe('POST /api/me/events', () => {
  it('creates the event for an allowlisted person: 201, owner flags, owner membership and no automatic station', async () => {
    const a = await allowlisted();
    const res = await h.request('POST', '/api/me/events', { cookie: a.token, headers: WRITE, body: validCreate({ name: '  Spaced  ', locales: ['de', 'de', 'en'] }) });
    expect(res.status).toBe(201);
    const body = res.body as { id: string };
    expect(body).toMatchObject({
      name: 'Spaced', locales: ['de', 'en'], defaultLocale: 'de', status: EVENT_STATUS.CONCEPT,
      startsAt: '2026-07-09T22:00:00.000Z', isManager: true, isOwner: true,
    });
    expect(body).not.toHaveProperty('ownerId');
    const [m] = await db.select().from(membership).where(eq(membership.eventId, body.id));
    expect(m).toMatchObject({ personId: a.person.id, isOwner: true, isManager: true });
    expect(await db.select().from(station).where(eq(station.eventId, body.id))).toHaveLength(0);
    const list = (await h.request('GET', '/api/me/events', { cookie: a.token })).body as { id: string }[];
    expect(list.map(e => e.id)).toContain(body.id);
  });

  it('refuses a person who is not allowlisted (403) and creates nothing', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    const name = `Nope ${randomUUID()}`;
    const res = await h.request('POST', '/api/me/events', { cookie: token, headers: WRITE, body: validCreate({ name }) });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: 'forbidden' });
    expect(await db.select().from(event).where(eq(event.name, name))).toHaveLength(0);
  });

  it('refuses without a session (401) and with a foreign or missing Origin (403)', async () => {
    const a = await allowlisted();
    const name = `Origin ${randomUUID()}`;
    expect((await h.request('POST', '/api/me/events', { headers: WRITE, body: validCreate({ name }) })).status).toBe(401);
    expect((await h.request('POST', '/api/me/events', { cookie: a.token, headers: FOREIGN, body: validCreate({ name }) })).status).toBe(403);
    expect((await h.request('POST', '/api/me/events', { cookie: a.token, body: validCreate({ name }) })).status).toBe(403);
    expect(await db.select().from(event).where(eq(event.name, name))).toHaveLength(0);
  });

  it.each([
    ['empty name', { name: '   ' }],
    ['missing name', { name: undefined }],
    ['end before start', { startsAt: '2026-07-13T22:00:00Z', endsAt: '2026-07-09T22:00:00Z' }],
    ['end equals start', { endsAt: '2026-07-09T22:00:00Z' }],
    ['unknown language', { locales: ['de', 'xx'] }],
    ['empty language list', { locales: [] }],
    ['default language not in the list', { locales: ['en'], defaultLocale: 'de' }],
    ['bad date', { startsAt: 'tomorrow' }],
    ['start in the year 0227 (typo)', { startsAt: '0227-04-19T22:00:00Z' }],
    ['end after the year 2100', { endsAt: '2102-01-01T00:00:00Z' }],
  ])('answers 400 for %s', async (_label, overrides) => {
    const a = await allowlisted();
    const name = `Bad ${randomUUID()}`;
    const res = await h.request('POST', '/api/me/events', { cookie: a.token, headers: WRITE, body: validCreate({ name, ...overrides }) });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
  });
});

describe('GET /api/manager/events/[eventId]', () => {
  it('returns the event with the caller\'s flags to a manager and to the owner', async () => {
    const w = await world();
    const m = await h.request('GET', path(w.ev.id), { cookie: w.managerToken });
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({ id: w.ev.id, name: w.ev.name, isManager: true, isOwner: false });
    expect(m.body).not.toHaveProperty('ownerId');
    const o = await h.request('GET', path(w.ev.id), { cookie: w.ownerToken });
    expect(o.body).toMatchObject({ isManager: true, isOwner: true });
  });

  it('gives the same 403 for helper, manager of another event, non-member, unknown event and malformed id; 401 without session', async () => {
    const w = await world();
    const denied = [
      [path(w.ev.id), w.helperToken],
      [path(w.ev.id), w.otherManagerToken],
      [path(w.ev.id), w.outsiderToken],
      [path(randomUUID()), w.managerToken],
      [path('not-a-uuid'), w.managerToken],
    ] as const;
    for (const [p, cookie] of denied) {
      const res = await h.request('GET', p, { cookie });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ code: 'forbidden' });
    }
    expect((await h.request('GET', path(w.ev.id))).status).toBe(401);
  });
});

describe('PATCH /api/manager/events/[eventId]', () => {
  it('changes the given fields only and returns the event with flags (manager and owner)', async () => {
    const w = await world();
    const res = await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { name: 'Renamed', locales: ['en'], defaultLocale: 'en' } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: w.ev.id, name: 'Renamed', locales: ['en'], defaultLocale: 'en', isManager: true, isOwner: false });
    expect(res.body).toMatchObject({ startsAt: w.ev.startsAt.toISOString(), endsAt: w.ev.endsAt.toISOString() });
    const o = await h.request('PATCH', path(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { name: 'By owner' } });
    expect(o.status).toBe(200);
    expect(o.body).toMatchObject({ name: 'By owner', isOwner: true });
  });

  it('refuses helper, manager of another event, non-member, unknown event, malformed id (403) and changes nothing', async () => {
    const w = await world();
    const body = { name: 'Hacked' };
    for (const [p, cookie] of [
      [path(w.ev.id), w.helperToken],
      [path(w.ev.id), w.otherManagerToken],
      [path(w.ev.id), w.outsiderToken],
      [path(randomUUID()), w.managerToken],
      [path('not-a-uuid'), w.managerToken],
    ] as const) {
      const res = await h.request('PATCH', p, { cookie, headers: WRITE, body });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ code: 'forbidden' });
    }
    expect((await db.select().from(event).where(eq(event.id, w.ev.id)))[0]!.name).toBe(w.ev.name);
  });

  it('refuses without session (401) and with a foreign Origin (403)', async () => {
    const w = await world();
    expect((await h.request('PATCH', path(w.ev.id), { headers: WRITE, body: { name: 'X' } })).status).toBe(401);
    expect((await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: FOREIGN, body: { name: 'X' } })).status).toBe(403);
    expect((await db.select().from(event).where(eq(event.id, w.ev.id)))[0]!.name).toBe(w.ev.name);
  });

  it.each([
    ['empty name', { name: '  ' }],
    ['end before start', { endsAt: '2000-01-01T00:00:00Z' }],
    ['unknown language', { locales: ['de', 'xx'] }],
    ['default language not in the list', { locales: ['en'] }],
    ['empty body', {}],
    ['only unknown fields', { ownerId: randomUUID() }],
  ])('answers 400 for %s and changes nothing', async (_label, body) => {
    const w = await world();
    const res = await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
    const [row] = await db.select().from(event).where(eq(event.id, w.ev.id));
    expect(row).toMatchObject({ name: w.ev.name, ownerId: w.ev.ownerId });
  });

  it('refuses an archived event with 409 and changes nothing', async () => {
    const w = await world();
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id));
    const res = await h.request('PATCH', path(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { name: 'Late' } });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'event_archived' });
    expect((await db.select().from(event).where(eq(event.id, w.ev.id)))[0]!.name).toBe(w.ev.name);
    expect((await h.request('GET', path(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });
});

describe('POST /api/owner/events/[eventId]/status', () => {
  it('lets the owner set ongoing and back to concept; returns the event with flags', async () => {
    const w = await world();
    await db.update(event).set({ status: EVENT_STATUS.CONCEPT }).where(eq(event.id, w.ev.id));
    const up = await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { status: 'ongoing' } });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ id: w.ev.id, status: 'ongoing', isManager: true, isOwner: true });
    const down = await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { status: 'concept' } });
    expect(down.body).toMatchObject({ status: 'concept' });
  });

  it('refuses back to concept with assignments (409) and keeps the status', async () => {
    const w = await world();
    const st = await createStation(db, { eventId: w.ev.id });
    const sh = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: sh.id, personId: w.helper.id });
    const res = await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { status: 'concept' } });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'event_has_assignments' });
    expect((await db.select().from(event).where(eq(event.id, w.ev.id)))[0]!.status).toBe(EVENT_STATUS.ONGOING);
  });

  it('refuses a status change on an archived event (409)', async () => {
    const w = await world();
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id));
    const res = await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body: { status: 'ongoing' } });
    expect(res.status).toBe(409);
  });

  it('refuses manager, helper, other event, non-member, unknown and malformed ids (403); 401 without session; 403 foreign Origin', async () => {
    const w = await world();
    const body = { status: 'concept' };
    for (const [p, cookie] of [
      [statusPath(w.ev.id), w.managerToken],
      [statusPath(w.ev.id), w.helperToken],
      [statusPath(w.ev.id), w.otherManagerToken],
      [statusPath(w.ev.id), w.outsiderToken],
      [statusPath(randomUUID()), w.ownerToken],
      [statusPath('not-a-uuid'), w.ownerToken],
    ] as const) {
      const res = await h.request('POST', p, { cookie, headers: WRITE, body });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ code: 'forbidden' });
    }
    expect((await h.request('POST', statusPath(w.ev.id), { headers: WRITE, body })).status).toBe(401);
    expect((await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: FOREIGN, body })).status).toBe(403);
    expect((await db.select().from(event).where(eq(event.id, w.ev.id)))[0]!.status).toBe(EVENT_STATUS.ONGOING);
  });

  it.each([
    ['archived (separate action)', { status: 'archived' }],
    ['unknown status', { status: 'done' }],
    ['missing status', {}],
  ])('answers 400 for %s', async (_label, body) => {
    const w = await world();
    const res = await h.request('POST', statusPath(w.ev.id), { cookie: w.ownerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
  });
});

describe('an event cannot start in the past', () => {
  // The default start is 2026-07-10 00:00 in Berlin (2026-07-09T22:00:00Z).
  const DURING_EVENT = new Date('2026-07-12T10:00:00Z');
  const START_DAY = new Date('2026-07-10T15:00:00Z');

  it('refuses a creation whose first day is before today (400) and creates nothing', async () => {
    h.clock.now = DURING_EVENT;
    const a = await allowlisted();
    const name = `Past ${randomUUID()}`;
    const res = await h.request('POST', '/api/me/events', { cookie: a.token, headers: WRITE, body: validCreate({ name }) });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'event_start_in_past' });
    expect(await db.select().from(event).where(eq(event.name, name))).toHaveLength(0);
  });

  it('allows a creation whose first day is today, whatever the time of day', async () => {
    h.clock.now = START_DAY;
    const a = await allowlisted();
    const res = await h.request('POST', '/api/me/events', { cookie: a.token, headers: WRITE, body: validCreate({ name: `Today ${randomUUID()}` }) });
    expect(res.status).toBe(201);
  });

  it('lets a running event be changed as long as its start stays', async () => {
    h.clock.now = DURING_EVENT;
    const w = await world();
    const res = await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { name: 'Still running' } });
    expect(res.status).toBe(200);
    const same = await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { startsAt: '2026-07-09T22:00:00Z' } });
    expect(same.status).toBe(200);
  });

  it('refuses moving the start to a day in the past and allows moving it to the future', async () => {
    h.clock.now = DURING_EVENT;
    const w = await world();
    const past = await h.request('PATCH', path(w.ev.id), { cookie: w.managerToken, headers: WRITE, body: { startsAt: '2026-07-05T22:00:00Z' } });
    expect(past.status).toBe(400);
    expect(past.body).toMatchObject({ code: 'event_start_in_past' });
    const future = await h.request('PATCH', path(w.ev.id), {
      cookie: w.managerToken, headers: WRITE, body: { startsAt: '2026-07-19T22:00:00Z', endsAt: '2026-07-21T22:00:00Z' },
    });
    expect(future.status).toBe(200);
    const [row] = await db.select().from(event).where(eq(event.id, w.ev.id));
    expect(row!.startsAt.toISOString()).toBe('2026-07-19T22:00:00.000Z');
  });
});
