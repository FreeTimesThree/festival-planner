import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { loginRelease, platformAdmin } from '../../server/database/schema';
import { createRateLimiter, IDENTITY_LIMITS, settlePendingMail, VERIFY_FAILURE, verifyCode } from '#modules/identity';
import { createFileMailer } from '#modules/messaging/outbound/file';
import requestCodeRoute from '../../server/api/auth/request-code.post';
import verifyCodeRoute from '../../server/api/auth/verify-code.post';
import meGetRoute from '../../server/api/me/index.get';
import memberReleaseRoute from '../../server/api/manager/events/[eventId]/members/[personId]/login-release.post';
import memberStatusRoute from '../../server/api/manager/events/[eventId]/members/[personId]/login-status.get';
import platformReleaseRoute from '../../server/api/platform/login-release.post';
import platformNetworksRoute from '../../server/api/platform/login-release-networks.post';
import { createTestDb } from '../helpers/db';
import { createEvent, createMember, createPerson } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { latestMailTo } from '../helpers/mail';

const db = createTestDb();
const ORIGIN = 'http://localhost:3000';
const WRITE = { origin: ORIGIN };

let h: Awaited<ReturnType<typeof createHttpHarness>>;
let mailDir: string;

beforeAll(async () => {
  mailDir = await mkdtemp(join(tmpdir(), 'routes-release-'));
  h = await createHttpHarness({
    db,
    proxyWatch: null,
    mailer: createFileMailer(mailDir),
    routes: (router) => {
      router.post('/api/auth/request-code', requestCodeRoute);
      router.post('/api/auth/verify-code', verifyCodeRoute);
      router.get('/api/me', meGetRoute);
      router.post('/api/manager/events/:eventId/members/:personId/login-release', memberReleaseRoute);
      router.get('/api/manager/events/:eventId/members/:personId/login-status', memberStatusRoute);
      router.post('/api/platform/login-release', platformReleaseRoute);
      router.post('/api/platform/login-release-networks', platformNetworksRoute);
    },
  });
});

afterAll(async () => {
  await h.close();
  await db.$client.end();
  await rm(mailDir, { recursive: true, force: true });
});

beforeEach(() => {
  h.clock.now = new Date();
  h.deps.limiter = createRateLimiter(() => h.clock.now);
  h.deps.limits = { ...IDENTITY_LIMITS };
});

const requestCode = (address: string) => h.request('POST', '/api/auth/request-code', { headers: WRITE, body: { address } });
const releasePath = (eventId: string, personId: string, leaf = 'login-release') => `/api/manager/events/${eventId}/members/${personId}/${leaf}`;

async function world() {
  const ev = await createEvent(db);
  const manager = await createMember(db, ev, { isManager: true });
  const helper = await createMember(db, ev);
  const target = await createMember(db, ev);
  return { ev, manager, helper, target, managerToken: await h.createSessionFor(manager.id), helperToken: await h.createSessionFor(helper.id) };
}

async function lock(address: string) {
  expect((await requestCode(address)).status).toBe(202);
  for (let i = 0; i < IDENTITY_LIMITS.maxAttempts; i++) {
    expect(await verifyCode(h.deps, { address, code: '00000000', ip: null })).toMatchObject({ reason: VERIFY_FAILURE.WRONG_CODE });
  }
}
const countRows = async (personId: string) => (await db.select().from(loginRelease).where(eq(loginRelease.personId, personId))).length;

describe('manager login release', () => {
  it('releases with 204 and a following code request works (end to end: sign in)', async () => {
    const w = await world();
    await lock(w.target.email);
    expect((await requestCode(w.target.email)).status).toBe(429);
    const status = await h.request('GET', releasePath(w.ev.id, w.target.id, 'login-status'), { cookie: w.managerToken });
    expect(status.body).toEqual({ status: 'code_locked' });

    const res = await h.request('POST', releasePath(w.ev.id, w.target.id), { cookie: w.managerToken, headers: WRITE });
    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
    expect((await h.request('GET', releasePath(w.ev.id, w.target.id, 'login-status'), { cookie: w.managerToken })).body).toEqual({ status: 'ok' });

    expect((await requestCode(w.target.email)).status).toBe(202);
    await settlePendingMail();
    const code = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec((await latestMailTo(mailDir, w.target.email))!.text)![0];
    const verify = await h.request('POST', '/api/auth/verify-code', { headers: WRITE, body: { address: w.target.email, code } });
    expect(verify.status).toBe(200);
    const token = /^session=([^;]+)/.exec(verify.setCookie[0]!)![1]!;
    const profile = await h.request('GET', '/api/me', { cookie: token });
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({ email: w.target.email });
    expect(await countRows(w.target.id)).toBe(1);
  });

  it('refuses a helper (403) and no cookie (401) on both routes', async () => {
    const w = await world();
    await lock(w.target.email);
    for (const [method, leaf] of [['POST', 'login-release'], ['GET', 'login-status']] as const) {
      const path = releasePath(w.ev.id, w.target.id, leaf);
      expect((await h.request(method, path, { cookie: w.helperToken, headers: WRITE })).status).toBe(403);
      expect((await h.request(method, path, { headers: WRITE })).status).toBe(401);
    }
    expect(await countRows(w.target.id)).toBe(0);
    expect((await requestCode(w.target.email)).status).toBe(429);
  });

  it('refuses a foreign Origin (403) and releases nothing', async () => {
    const w = await world();
    await lock(w.target.email);
    const res = await h.request('POST', releasePath(w.ev.id, w.target.id), { cookie: w.managerToken, headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(await countRows(w.target.id)).toBe(0);
    expect((await requestCode(w.target.email)).status).toBe(429);
  });

  it('answers a malformed or unknown personId with 403, like every other denial', async () => {
    const w = await world();
    const outsider = await createPerson(db);
    for (const id of ['not-a-uuid', randomUUID(), outsider.id]) {
      expect((await h.request('POST', releasePath(w.ev.id, id), { cookie: w.managerToken, headers: WRITE })).status).toBe(403);
      expect((await h.request('GET', releasePath(w.ev.id, id, 'login-status'), { cookie: w.managerToken })).status).toBe(403);
    }
    expect(await countRows(outsider.id)).toBe(0);
  });

  it('login-status returns only { status }', async () => {
    const w = await world();
    const res = await h.request('GET', releasePath(w.ev.id, w.target.id, 'login-status'), { cookie: w.managerToken });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('platform login release', () => {
  async function adminToken() {
    const p = await createPerson(db);
    await db.insert(platformAdmin).values({ email: p.email });
    return { p, token: await h.createSessionFor(p.id) };
  }

  it('gives 204 for an admin (by address and networks) and 403 for a non-admin', async () => {
    const { p, token } = await adminToken();
    const target = await createPerson(db);
    await lock(target.email);
    const res = await h.request('POST', '/api/platform/login-release', { cookie: token, headers: WRITE, body: { email: target.email } });
    expect(res.status).toBe(204);
    expect((await requestCode(target.email)).status).toBe(202);
    expect((await h.request('POST', '/api/platform/login-release-networks', { cookie: token, headers: WRITE })).status).toBe(204);
    expect((await db.select().from(loginRelease).where(eq(loginRelease.actorId, p.id)))).toHaveLength(2);

    const w = await world();
    for (const [path, body] of [['/api/platform/login-release', { email: target.email }], ['/api/platform/login-release-networks', undefined]] as const) {
      expect((await h.request('POST', path, { cookie: w.managerToken, headers: WRITE, body })).status).toBe(403);
      expect((await h.request('POST', path, { headers: WRITE, body })).status).toBe(401);
    }
  });

  it('rejects an invalid address from an admin with 400', async () => {
    const { token } = await adminToken();
    expect((await h.request('POST', '/api/platform/login-release', { cookie: token, headers: WRITE, body: { email: 'nope' } })).status).toBe(400);
  });
});
