import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Router } from 'h3';
import { assignment, assignmentLog, event, eventInvitation, loginCode, membership, person } from '../../server/database/schema';
import { IDENTITY_LIMITS } from '#modules/identity';
import { EVENT_STATUS, MAX_MEMBERS_PER_REQUEST } from '#shared/domain';
import membersGet from '../../server/api/manager/events/[eventId]/members/index.get';
import membersPost from '../../server/api/manager/events/[eventId]/members/index.post';
import invitationPost from '../../server/api/manager/events/[eventId]/members/[personId]/invitation.post';
import memberPatch from '../../server/api/manager/events/[eventId]/members/[personId]/index.patch';
import memberDelete from '../../server/api/manager/events/[eventId]/members/[personId]/index.delete';
import { createTestDb } from '../helpers/db';
import { createAssignment, createMember, createShift, createStation } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { FOREIGN, planningWorld, unknownId, WRITE } from '../helpers/planning-routes';

const db = createTestDb();
let h: Awaited<ReturnType<typeof createHttpHarness>>;

function routes(router: Router) {
  const base = '/api/manager/events/:eventId/members';
  router.get(base, membersGet);
  router.post(base, membersPost);
  router.patch(`${base}/:personId`, memberPatch);
  router.delete(`${base}/:personId`, memberDelete);
  router.post(`${base}/:personId/invitation`, invitationPost);
}

beforeAll(async () => {
  h = await createHttpHarness({ db, proxyWatch: null, routes });
});
afterAll(async () => {
  await h.close();
  await db.$client.end();
});

const members = (id: string) => `/api/manager/events/${id}/members`;
const memberPath = (id: string, personId: string) => `${members(id)}/${personId}`;
const rows = (eventId: string) => db.select().from(membership).where(eq(membership.eventId, eventId));
const addr = (i: number) => `bulk-${i}-${Math.random().toString(36).slice(2)}@example.test`;

async function world() {
  const w = await planningWorld(db, h);
  const target = await createMember(db, w.ev);
  return { ...w, target };
}

describe('member routes: permission matrix', () => {
  it('refuses everyone but a manager or owner of the event, and changes nothing', async () => {
    const w = await world();
    const foreign = await createMember(db, w.otherEvent);
    const before = (await rows(w.ev.id)).length;
    const calls: [string, string, unknown?][] = [
      ['GET', members(w.ev.id)],
      ['POST', members(w.ev.id), { addresses: ['new@example.test'], role: 'helper' }],
      ['PATCH', memberPath(w.ev.id, w.target.id), { role: 'manager' }],
      ['DELETE', memberPath(w.ev.id, w.target.id)],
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
    expect(await rows(w.ev.id)).toHaveLength(before);
    expect((await h.request('GET', members(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
    // a person of another event is refused like an unknown or malformed id
    for (const id of [foreign.id, unknownId(), 'not-a-uuid']) {
      for (const [method, body] of [['PATCH', { role: 'manager' }], ['DELETE', undefined]] as const) {
        const res = await h.request(method, memberPath(w.ev.id, id), { cookie: w.managerToken, headers: WRITE, body });
        expect(res.status, `${method} ${id}`).toBe(403);
        expect(res.body).toEqual({ code: 'forbidden' });
      }
    }
    expect(await rows(w.otherEvent.id)).toHaveLength(2);
  });
});

describe('member routes: list', () => {
  it('lists only the members of the event, with role flags, sign-up count and login status', async () => {
    const w = await world();
    const foreign = await createMember(db, w.otherEvent);
    const st = await createStation(db, { eventId: w.ev.id });
    const sh = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: sh.id, personId: w.target.id });
    const res = await h.request('GET', members(w.ev.id), { cookie: w.managerToken });
    expect(res.status).toBe(200);
    const list = res.body as { personId: string, address: string, isManager: boolean, isOwner: boolean, assignmentCount: number, loginStatus: string }[];
    expect(list).toHaveLength(4);
    expect(list.map(m => m.address)).not.toContain(foreign.email);
    expect(JSON.stringify(res.body)).not.toContain(foreign.email);
    expect(list.find(m => m.personId === w.target.id)).toMatchObject({ address: w.target.email, isManager: false, isOwner: false, assignmentCount: 1, loginStatus: 'ok' });
    expect(list[0]).toMatchObject({ isOwner: true });
  });
});

describe('member routes: login status in the list', () => {
  it('shows a locked code for that member only', async () => {
    const w = await world();
    await db.insert(loginCode).values({ address: w.target.email, codeHash: 'x', expiresAt: new Date(Date.now() + 600000), attempts: IDENTITY_LIMITS.maxAttempts });
    const res = await h.request('GET', members(w.ev.id), { cookie: w.managerToken });
    const list = res.body as { personId: string, loginStatus: string }[];
    expect(list.find(m => m.personId === w.target.id)!.loginStatus).toBe('code_locked');
    expect(list.filter(m => m.loginStatus !== 'ok')).toHaveLength(1);
  });
});

describe('member routes: add', () => {
  it('adds, promotes and reports per address; adding as helper never demotes', async () => {
    const w = await world();
    const c = { cookie: w.managerToken, headers: WRITE };
    const body = { addresses: [' New@Example.test ', w.target.email, 'new@example.test'], role: 'manager' };
    const res = await h.request('POST', members(w.ev.id), { ...c, body });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: 1, promoted: 1, alreadyMember: 0 });
    const results = (res.body as { results: { address: string, result: string }[] }).results;
    expect(results.map(r => [r.address, r.result])).toEqual([['new@example.test', 'added'], [w.target.email, 'promoted']]);
    const again = await h.request('POST', members(w.ev.id), { ...c, body: { addresses: [w.target.email], role: 'helper' } });
    expect(again.body).toMatchObject({ added: 0, promoted: 0, alreadyMember: 1 });
    const [t] = await db.select().from(membership).where(and(eq(membership.eventId, w.ev.id), eq(membership.personId, w.target.id)));
    expect(t!.isManager).toBe(true);
  });

  it.each([
    ['an invalid address', (a: string) => ({ addresses: [a, 'nope'], role: 'helper' }), 'invalid_address'],
    ['an empty list', () => ({ addresses: [], role: 'helper' }), 'validation_error'],
    ['an unknown role', (a: string) => ({ addresses: [a], role: 'owner' }), 'validation_error'],
    ['no body', () => undefined, 'validation_error'],
  ])('answers 400 for %s and writes nothing', async (_l, makeBody, code) => {
    const w = await world();
    const probe = addr(0);
    const body = makeBody(probe);
    const res = await h.request('POST', members(w.ev.id), { cookie: w.managerToken, headers: WRITE, body });
    expect(res.status).toBe(400);
    expect((res.body as { code: string }).code).toBe(code);
    expect(await rows(w.ev.id)).toHaveLength(4);
    expect(await db.select().from(person).where(eq(person.email, probe))).toHaveLength(0);
    if (code === 'invalid_address') {
      expect(res.body).toEqual({ code, positions: [1] });
    }
  });

  it('accepts 1000 distinct addresses and refuses 1001 with too_many_members, nothing written', async () => {
    const w = await world();
    const c = { cookie: w.managerToken, headers: WRITE };
    const many = Array.from({ length: MAX_MEMBERS_PER_REQUEST + 1 }, (_, i) => addr(i));
    const refused = await h.request('POST', members(w.ev.id), { ...c, body: { addresses: many, role: 'helper' } });
    expect(refused.status).toBe(400);
    expect((refused.body as { code: string }).code).toBe('too_many_members');
    expect(await rows(w.ev.id)).toHaveLength(4);
    // duplicates do not count: 1001 raw lines of 1000 distinct addresses pass
    const ok = await h.request('POST', members(w.ev.id), { ...c, body: { addresses: [...many.slice(0, MAX_MEMBERS_PER_REQUEST), many[0]], role: 'helper' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ added: MAX_MEMBERS_PER_REQUEST });
    expect(await rows(w.ev.id)).toHaveLength(4 + MAX_MEMBERS_PER_REQUEST);
  }, 30000);
});

describe('member routes: role and remove', () => {
  it('promotes and withdraws the manager role; the owner is protected (409)', async () => {
    const w = await world();
    const c = { cookie: w.managerToken, headers: WRITE };
    const up = await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'manager' } });
    expect(up.status).toBe(200);
    expect(up.body).toEqual({ isManager: true, isOwner: false });
    const down = await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'helper' } });
    expect(down.body).toEqual({ isManager: false, isOwner: false });
    expect((await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'owner' } })).status).toBe(400);

    const [owner] = await db.select().from(membership).where(and(eq(membership.eventId, w.ev.id), eq(membership.isOwner, true)));
    for (const [method, body] of [['PATCH', { role: 'helper' }], ['DELETE', undefined]] as const) {
      const res = await h.request(method, memberPath(w.ev.id, owner!.personId), { ...c, body });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ code: 'owner_protected' });
    }
    expect((await rows(w.ev.id)).find(m => m.personId === owner!.personId)).toBeTruthy();
  });

  it('removes a helper with sign-ups: sign-ups gone, one log row each by the acting manager; a manager is refused (409)', async () => {
    const w = await world();
    const actor = (await db.select().from(membership).where(and(eq(membership.eventId, w.ev.id), eq(membership.isManager, true), eq(membership.isOwner, false))))[0]!;
    const st = await createStation(db, { eventId: w.ev.id });
    const sh = await createShift(db, { eventId: w.ev.id, stationId: st.id });
    await createAssignment(db, { eventId: w.ev.id, shiftId: sh.id, personId: w.target.id });
    const c = { cookie: w.managerToken, headers: WRITE };

    await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'manager' } });
    const refused = await h.request('DELETE', memberPath(w.ev.id, w.target.id), c);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ code: 'member_is_manager' });
    await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'helper' } });

    const res = await h.request('DELETE', memberPath(w.ev.id, w.target.id), c);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ removedAssignments: 1 });
    expect(await db.select().from(assignment).where(eq(assignment.personId, w.target.id))).toHaveLength(0);
    expect((await rows(w.ev.id)).some(m => m.personId === w.target.id)).toBe(false);
    const log = await db.select().from(assignmentLog).where(and(eq(assignmentLog.personId, w.target.id), eq(assignmentLog.eventId, w.ev.id)));
    expect(log.filter(l => l.action === 'removed_by_manager').map(l => l.authorId)).toEqual([actor.personId]);
    expect((await db.select().from(person).where(eq(person.id, w.target.id)))).toHaveLength(1);
  });
});

describe('member routes: archived event', () => {
  it('refuses add, role change and removal (409) but still lists', async () => {
    const w = await world();
    await db.update(event).set({ status: EVENT_STATUS.ARCHIVED }).where(eq(event.id, w.ev.id));
    const c = { cookie: w.ownerToken, headers: WRITE };
    for (const r of [
      await h.request('POST', members(w.ev.id), { ...c, body: { addresses: ['a@example.test'], role: 'helper' } }),
      await h.request('PATCH', memberPath(w.ev.id, w.target.id), { ...c, body: { role: 'manager' } }),
      await h.request('DELETE', memberPath(w.ev.id, w.target.id), c),
    ]) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ code: 'event_archived' });
    }
    expect(await rows(w.ev.id)).toHaveLength(4);
    expect((await h.request('GET', members(w.ev.id), { cookie: w.ownerToken })).status).toBe(200);
  });
});

describe('member routes: invitations', () => {
  const invitation = (id: string, personId: string) => `${memberPath(id, personId)}/invitation`;
  const status = async (w: Awaited<ReturnType<typeof world>>, personId: string) => {
    const res = await h.request('GET', members(w.ev.id), { cookie: w.managerToken });
    return (res.body as { personId: string, invitationStatus: string }[]).find(m => m.personId === personId)!.invitationStatus;
  };

  it('lists none, queued, sent and failed per member', async () => {
    const w = await world();
    const [a, b, c] = [await createMember(db, w.ev), await createMember(db, w.ev), await createMember(db, w.ev)];
    await db.insert(eventInvitation).values([
      { eventId: w.ev.id, personId: a.id, state: 'queued' },
      { eventId: w.ev.id, personId: b.id, state: 'sent' },
      { eventId: w.ev.id, personId: c.id, state: 'failed' },
    ]);
    expect(await status(w, w.target.id)).toBe('none');
    expect(await status(w, a.id)).toBe('queued');
    expect(await status(w, b.id)).toBe('sent');
    expect(await status(w, c.id)).toBe('failed');
  });

  it('resends as manager, answers the new status and limits to once a minute', async () => {
    const w = await world();
    const c = { cookie: w.managerToken, headers: WRITE };
    const res = await h.request('POST', invitation(w.ev.id, w.target.id), c);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ invitationStatus: 'queued' });
    expect(await status(w, w.target.id)).toBe('queued');
    const again = await h.request('POST', invitation(w.ev.id, w.target.id), c);
    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ code: 'too_many_requests' });
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('gives the same 403 to other roles and to unknown or foreign people, 409 for the owner', async () => {
    const w = await world();
    const foreign = await createMember(db, w.otherEvent);
    for (const cookie of [w.helperToken, w.otherManagerToken, w.outsiderToken]) {
      const res = await h.request('POST', invitation(w.ev.id, w.target.id), { cookie, headers: WRITE });
      expect([res.status, res.body]).toEqual([403, { code: 'forbidden' }]);
    }
    for (const id of [foreign.id, unknownId(), 'not-a-uuid']) {
      const res = await h.request('POST', invitation(w.ev.id, id), { cookie: w.managerToken, headers: WRITE });
      expect([res.status, res.body]).toEqual([403, { code: 'forbidden' }]);
    }
    const [owner] = await db.select().from(membership).where(and(eq(membership.eventId, w.ev.id), eq(membership.isOwner, true)));
    const res = await h.request('POST', invitation(w.ev.id, owner!.personId), { cookie: w.managerToken, headers: WRITE });
    expect([res.status, res.body]).toEqual([409, { code: 'owner_protected' }]);
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.eventId, w.ev.id))).toHaveLength(0);
  });

  it('refuses concept and archived events with 409 invitation_not_allowed', async () => {
    for (const status of [EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED]) {
      const w = await world();
      await db.update(event).set({ status }).where(eq(event.id, w.ev.id));
      const res = await h.request('POST', invitation(w.ev.id, w.target.id), { cookie: w.ownerToken, headers: WRITE });
      // archived events refuse writes in general, as the sibling routes do
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ code: status === EVENT_STATUS.ARCHIVED ? 'event_archived' : 'invitation_not_allowed' });
    }
  });
});
