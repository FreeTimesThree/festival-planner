import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { loginCode, ownerAllowlist, person, platformAdmin, session } from '../../server/database/schema';
import { createRateLimiter, IDENTITY_LIMITS, settlePendingMail } from '#modules/identity';
import { createFileMailer } from '#modules/messaging/outbound/file';
import requestCodeRoute from '../../server/api/auth/request-code.post';
import verifyCodeRoute from '../../server/api/auth/verify-code.post';
import signOutRoute from '../../server/api/auth/sign-out.post';
import meGetRoute from '../../server/api/me/index.get';
import mePatchRoute from '../../server/api/me/index.patch';
import allowlistGetRoute from '../../server/api/platform/owner-allowlist/index.get';
import allowlistPostRoute from '../../server/api/platform/owner-allowlist/index.post';
import allowlistDeleteRoute from '../../server/api/platform/owner-allowlist/[email].delete';
import { createTestDb } from '../helpers/db';
import { createPerson } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { latestMailTo, readMails } from '../helpers/mail';

const db = createTestDb();
const ORIGIN = 'http://localhost:3000';
const WRITE = { origin: ORIGIN };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const addr = () => `${randomUUID()}@example.test`;

let h: Awaited<ReturnType<typeof createHttpHarness>>;
let mailDir: string;

beforeAll(async () => {
  mailDir = await mkdtemp(join(tmpdir(), 'routes-auth-'));
  h = await createHttpHarness({
    db,
    proxyWatch: null,
    mailer: createFileMailer(mailDir),
    routes: (router) => {
      router.post('/api/auth/request-code', requestCodeRoute);
      router.post('/api/auth/verify-code', verifyCodeRoute);
      router.post('/api/auth/sign-out', signOutRoute);
      router.get('/api/me', meGetRoute);
      router.patch('/api/me', mePatchRoute);
      router.get('/api/platform/owner-allowlist', allowlistGetRoute);
      router.post('/api/platform/owner-allowlist', allowlistPostRoute);
      router.delete('/api/platform/owner-allowlist/:email', allowlistDeleteRoute);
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

const advance = (ms: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + ms);
};
const requestCode = (address: string, extra: { locale?: string, headers?: Record<string, string> } = {}) =>
  h.request('POST', '/api/auth/request-code', {
    headers: { ...WRITE, ...extra.headers },
    body: { address, ...(extra.locale ? { locale: extra.locale } : {}) },
  });
const verify = (address: string, code: string, cookie?: string) =>
  h.request('POST', '/api/auth/verify-code', { headers: WRITE, body: { address, code }, cookie });
const me = (cookie?: string) => h.request('GET', '/api/me', { cookie });
const patchMe = (cookie: string, body: unknown) => h.request('PATCH', '/api/me', { cookie, headers: WRITE, body });

async function mailTo(address: string) {
  await settlePendingMail();
  return latestMailTo(mailDir, address);
}
async function codeFor(address: string): Promise<string> {
  const mail = await mailTo(address);
  return /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(mail!.text)![0];
}
function tokenOf(res: { setCookie: string[] }): string {
  return /^session=([^;]+)/.exec(res.setCookie[0]!)![1]!;
}
/** Requests a code and verifies it; returns the verify response. */
async function login(address: string, cookie?: string) {
  expect((await requestCode(address)).status).toBe(202);
  return verify(address, await codeFor(address), cookie);
}
async function admin() {
  const email = addr();
  await db.insert(platformAdmin).values({ email });
  const p = await createPerson(db, { email });
  return { email, token: await h.createSessionFor(p.id) };
}

describe('login', () => {
  it('lets an allowlisted owner without a person sign in', async () => {
    const address = addr();
    await db.insert(ownerAllowlist).values({ email: address });
    expect(await db.select().from(person).where(eq(person.email, address))).toHaveLength(0);

    const res = await login(address);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const token = tokenOf(res);
    expect(JSON.stringify(res.body)).not.toContain(token);
    const cookie = res.setCookie[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).not.toMatch(/Secure/i); // the harness runs on http

    expect(await db.select().from(person).where(eq(person.email, address))).toHaveLength(1);
    const profile = await me(token);
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({ email: address, name: null, locale: null, isPlatformAdmin: false });
  });

  it('signs an existing person in again without a second person and with a different token', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const first = await login(address);
    advance(3 * MIN);
    const second = await login(address);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(tokenOf(first)).not.toBe(tokenOf(second));
    expect(await db.select().from(person).where(eq(person.email, address))).toHaveLength(1);
    expect((await me(tokenOf(first))).status).toBe(200);
    expect((await me(tokenOf(second))).status).toBe(200);
  });

  it('answers an unknown address like a known one and sends no mail', async () => {
    const known = addr();
    const unknown = addr();
    await createPerson(db, { email: known });
    const a = await requestCode(known);
    const b = await requestCode(unknown);
    expect(a.status).toBe(202);
    expect(a.body).toEqual({ ok: true });
    expect({ status: b.status, body: b.body }).toEqual({ status: a.status, body: a.body });
    expect(await mailTo(known)).toBeDefined();
    expect(await mailTo(unknown)).toBeUndefined();
    expect((await readMails(mailDir)).filter(m => m.to === unknown)).toHaveLength(0);
  });

  it('rejects the first of two codes and accepts the second', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address);
    const first = await codeFor(address);
    advance(IDENTITY_LIMITS.freshCodeWindowMs + 1000);
    await requestCode(address);
    const second = await codeFor(address);
    expect(second).not.toBe(first);
    const bad = await verify(address, first);
    expect(bad.status).toBe(401);
    expect(bad.body).toEqual({ code: 'invalid_code' });
    expect(bad.setCookie).toEqual([]);
    expect((await verify(address, second)).status).toBe(200);
  });

  it('gives the same 401 for a used code, wrong codes, a locked code and a code for another address', async () => {
    const address = addr();
    const other = addr();
    await createPerson(db, { email: address });
    await createPerson(db, { email: other });

    await requestCode(address);
    const code = await codeFor(address);
    expect((await verify(address, code)).status).toBe(200);
    const used = await verify(address, code);
    expect(used.status).toBe(401);
    expect(used.body).toEqual({ code: 'invalid_code' });

    advance(3 * MIN);
    await requestCode(address);
    const fresh = await codeFor(address);
    const wrong = fresh === 'AAAA-AAAA' ? 'BBBB-BBBB' : 'AAAA-AAAA';
    for (let i = 0; i < IDENTITY_LIMITS.maxAttempts; i++) {
      const res = await verify(address, wrong);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: 'invalid_code' });
    }
    const locked = await verify(address, fresh);
    expect(locked.status).toBe(401);
    expect(locked.body).toEqual({ code: 'invalid_code' });
    expect(locked.setCookie).toEqual([]);

    await requestCode(other);
    const otherCode = await codeFor(other);
    const mixed = await verify(address, otherCode);
    expect(mixed.status).toBe(401);
    expect(mixed.body).toEqual({ code: 'invalid_code' });
  });

  it('rejects an expired code', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address);
    const code = await codeFor(address);
    advance(5 * MIN);
    const res = await verify(address, code);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ code: 'invalid_code' });
  });

  it('renews the session: the old token stops working', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const first = await login(address);
    const oldToken = tokenOf(first);
    advance(3 * MIN);
    const second = await login(address, oldToken);
    expect(second.status).toBe(200);
    expect((await me(oldToken)).status).toBe(401);
    expect((await me(tokenOf(second))).status).toBe(200);
  });

  it('answers 400 for a malformed body without leaking more', async () => {
    const res = await h.request('POST', '/api/auth/verify-code', { headers: WRITE, body: { address: 5 } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error' });
  });
});

describe('sessions', () => {
  it('ends an idle session after 30 days', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    expect((await me(token)).status).toBe(200);
    advance(30 * DAY + MIN);
    expect((await me(token)).status).toBe(401);
  });

  it('renews the cookie only on the hourly touch, with Max-Age of 30 days', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    advance(59 * MIN);
    const early = await me(token);
    expect(early.status).toBe(200);
    expect(early.setCookie).toEqual([]);
    advance(2 * MIN);
    const touched = await me(token);
    expect(touched.status).toBe(200);
    expect(touched.setCookie).toHaveLength(1);
    const line = touched.setCookie[0]!;
    expect(line).toMatch(new RegExp(`^session=${token};`));
    for (const part of ['Max-Age=2592000', 'HttpOnly', 'SameSite=Lax', 'Path=/']) {
      expect(line).toContain(part);
    }
    expect(line).not.toContain('Secure');
    expect(touched.body).not.toHaveProperty('cookieMaxAgeSeconds');
    advance(MIN);
    expect((await me(token)).setCookie).toEqual([]);
  });

  it('shortens the renewed cookie to the time left under the 90-day cap; dies at 90 days', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    for (let i = 0; i < 8; i++) {
      advance(10 * DAY);
      expect((await me(token)).status).toBe(200);
    }
    advance(5 * DAY);
    const res = await me(token);
    expect(res.status).toBe(200);
    // 85 days after sign-in: 5 days left, never more than 30
    expect(res.setCookie[0]).toContain(`Max-Age=${5 * 86_400}`);
    advance(5 * DAY - MIN);
    expect((await me(token)).status).toBe(200);
    advance(MIN);
    expect((await me(token)).status).toBe(401);
    expect(await db.select().from(session).where(eq(session.personId, p.id))).toHaveLength(0);
  });

  it('signs out: the old cookie stops working, the cookie is cleared', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    const res = await h.request('POST', '/api/auth/sign-out', { cookie: token, headers: WRITE });
    expect(res.status).toBe(204);
    expect(res.setCookie[0]).toMatch(/^session=;/);
    expect(res.setCookie[0]).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
    expect((await me(token)).status).toBe(401);
  });

  it('answers 204 for sign-out without a cookie', async () => {
    const res = await h.request('POST', '/api/auth/sign-out', { headers: WRITE });
    expect(res.status).toBe(204);
  });
});

describe('PATCH /api/me', () => {
  it('stores a trimmed name and a locale', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    const named = await patchMe(token, { name: '  Ada Lovelace  ' });
    expect(named.status).toBe(200);
    expect(named.body).toMatchObject({ name: 'Ada Lovelace' });
    const localed = await patchMe(token, { locale: 'en' });
    expect(localed.status).toBe(200);
    expect(localed.body).toMatchObject({ name: 'Ada Lovelace', locale: 'en' });
    expect((await me(token)).body).toMatchObject({ name: 'Ada Lovelace', locale: 'en' });
  });

  it('rejects invalid input with 400 validation_error and stores nothing', async () => {
    const p = await createPerson(db, { name: 'Keep' });
    const token = await h.createSessionFor(p.id);
    for (const body of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(101) }, { locale: 'fr' }, {}, { name: 'Changed', locale: 'fr' }]) {
      const res = await patchMe(token, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toMatchObject({ code: 'validation_error' });
    }
    expect((await me(token)).body).toMatchObject({ name: 'Keep', locale: null });
  });

  it('needs a session and a same-origin call', async () => {
    expect((await h.request('PATCH', '/api/me', { headers: WRITE, body: { name: 'x' } })).status).toBe(401);
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    expect((await h.request('PATCH', '/api/me', { cookie: token, body: { name: 'x' } })).status).toBe(403);
  });
});

describe('mail language', () => {
  it('uses the body locale', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address, { locale: 'en' });
    expect((await mailTo(address))!.subject).toBe('Your sign-in code');
  });

  it('uses Accept-Language when the body has no locale', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address, { headers: { 'accept-language': 'en-GB' } });
    expect((await mailTo(address))!.subject).toBe('Your sign-in code');
  });

  it('prefers the stored locale of a known person over the request', async () => {
    const address = addr();
    await createPerson(db, { email: address, locale: 'de' });
    await requestCode(address, { locale: 'en', headers: { 'accept-language': 'en-GB' } });
    expect((await mailTo(address))!.subject).toBe('Dein Anmeldecode');
  });

  it('falls back to German without hints', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address);
    expect((await mailTo(address))!.subject).toBe('Dein Anmeldecode');
  });

  it('rejects an unsupported body locale with 400', async () => {
    expect((await requestCode(addr(), { locale: 'fr' })).status).toBe(400);
  });
});

describe('platform owner allowlist', () => {
  it('adds and removes an address, which starts and stops receiving codes', async () => {
    const { token } = await admin();
    const target = addr();

    expect((await requestCode(target)).status).toBe(202);
    expect(await mailTo(target)).toBeUndefined();

    const added = await h.request('POST', '/api/platform/owner-allowlist', { cookie: token, headers: WRITE, body: { email: `  ${target.toUpperCase()} ` } });
    expect(added.status).toBe(200);
    expect(added.body).toEqual({ email: target });
    const again = await h.request('POST', '/api/platform/owner-allowlist', { cookie: token, headers: WRITE, body: { email: target } });
    expect(again.status).toBe(200);
    const listed = await h.request('GET', '/api/platform/owner-allowlist', { cookie: token });
    expect(listed.status).toBe(200);
    expect((listed.body as { emails: string[] }).emails).toContain(target);

    advance(3 * MIN);
    await requestCode(target);
    const code = await codeFor(target);
    expect(code).toBeDefined();

    const removed = await h.request('DELETE', `/api/platform/owner-allowlist/${encodeURIComponent(target)}`, { cookie: token, headers: WRITE });
    expect(removed.status).toBe(204);
    expect((await h.request('DELETE', `/api/platform/owner-allowlist/${encodeURIComponent(target)}`, { cookie: token, headers: WRITE })).status).toBe(204);
    expect(((await h.request('GET', '/api/platform/owner-allowlist', { cookie: token })).body as { emails: string[] }).emails).not.toContain(target);

    // Removed: the open code no longer logs in (not eligible) and no new code is mailed.
    const before = (await readMails(mailDir)).filter(m => m.to === target).length;
    advance(3 * MIN);
    await requestCode(target);
    await settlePendingMail();
    expect((await readMails(mailDir)).filter(m => m.to === target)).toHaveLength(before);
    const late = await verify(target, code);
    expect(late.status).toBe(401);
  });

  it('answers 400 for an invalid address', async () => {
    const { token } = await admin();
    const res = await h.request('POST', '/api/platform/owner-allowlist', { cookie: token, headers: WRITE, body: { email: 'nope' } });
    expect(res.status).toBe(400);
  });

  it('refuses non-admins with 403 and unauthenticated callers with 401', async () => {
    const p = await createPerson(db);
    const token = await h.createSessionFor(p.id);
    const target = addr();
    const calls = [
      ['GET', '/api/platform/owner-allowlist', undefined],
      ['POST', '/api/platform/owner-allowlist', { email: target }],
      ['DELETE', `/api/platform/owner-allowlist/${encodeURIComponent(target)}`, undefined],
    ] as const;
    for (const [method, path, body] of calls) {
      expect((await h.request(method, path, { cookie: token, headers: WRITE, body })).status, `${method} as non-admin`).toBe(403);
      expect((await h.request(method, path, { headers: WRITE, body })).status, `${method} unauthenticated`).toBe(401);
    }
    expect(await db.select().from(ownerAllowlist).where(eq(ownerAllowlist.email, target))).toHaveLength(0);
  });
});

describe('request limits', () => {
  it.each(['known', 'unknown'])('refuses the 13th request in an hour for a %s address', async (kind) => {
    const address = addr();
    if (kind === 'known') {
      await createPerson(db, { email: address });
    }
    for (let i = 0; i < IDENTITY_LIMITS.requestsPerAddressPerHour; i++) {
      expect((await requestCode(address)).status, `request ${i + 1}`).toBe(202);
      advance(61_000);
    }
    const res = await requestCode(address);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: 'too_many_requests' });
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it.each(['known', 'unknown'])('refuses a second request within 60 seconds for a %s address', async (kind) => {
    const address = addr();
    if (kind === 'known') {
      await createPerson(db, { email: address });
    }
    expect((await requestCode(address)).status).toBe(202);
    advance(30_000);
    const res = await requestCode(address);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: 'too_many_requests' });
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it.each(['known', 'unknown'])('refuses the request after the per-IP limit (small injected limit), the address being %s', async (kind) => {
    h.deps.limits = { ...IDENTITY_LIMITS, requestsPerIpPerHour: 5 };
    for (let i = 0; i < 5; i++) {
      expect((await requestCode(addr())).status, `request ${i + 1}`).toBe(202);
    }
    const address = addr();
    if (kind === 'known') {
      await createPerson(db, { email: address });
    }
    const res = await requestCode(address);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: 'too_many_requests' });
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it('answers the failed verification after the per-IP budget like any failure, even with the correct code', async () => {
    h.deps.limits = { ...IDENTITY_LIMITS, verifyFailuresPerIpPerHour: 5 };
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address);
    const code = await codeFor(address);
    for (let i = 0; i < 5; i++) {
      const res = await verify(addr(), 'AAAA-AAAA');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: 'invalid_code' });
    }
    const blocked = await verify(address, code);
    expect(blocked.status).toBe(401);
    expect(blocked.body).toEqual({ code: 'invalid_code' });
    expect(blocked.setCookie).toEqual([]);
    // The refusal did not consume the code: once the budget is back it works.
    h.deps.limiter = createRateLimiter(() => h.clock.now);
    expect((await verify(address, code)).status).toBe(200);
  });
});

describe('login CSRF', () => {
  const foreign: Record<string, string>[] = [{ origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }];

  it.each(foreign)('refuses request-code with %j and changes nothing', async (headers) => {
    const address = addr();
    await createPerson(db, { email: address });
    const res = await h.request('POST', '/api/auth/request-code', { headers, body: { address } });
    expect(res.status).toBe(403);
    await settlePendingMail();
    expect(await mailTo(address)).toBeUndefined();
    expect(await db.select().from(loginCode).where(eq(loginCode.address, address))).toHaveLength(0);
  });

  it.each(foreign)('refuses verify-code with %j and changes nothing', async (headers) => {
    const address = addr();
    await createPerson(db, { email: address });
    await requestCode(address);
    const code = await codeFor(address);
    const res = await h.request('POST', '/api/auth/verify-code', { headers, body: { address, code } });
    expect(res.status).toBe(403);
    expect(res.setCookie).toEqual([]);
    // The code is still usable and no failure was counted.
    expect((await verify(address, code)).status).toBe(200);
  });
});

// Last on purpose: this harness replaces the app runtime of the one above.
describe('secure cookies (https base URL)', () => {
  it('uses the __Host- cookie name for sign-in and sign-out', async () => {
    const secureOrigin = 'https://planner.example.test';
    const hs = await createHttpHarness({ db, proxyWatch: null, baseUrl: secureOrigin, mailer: createFileMailer(mailDir), routes: (router) => {
      router.post('/api/auth/request-code', requestCodeRoute);
      router.post('/api/auth/verify-code', verifyCodeRoute);
      router.post('/api/auth/sign-out', signOutRoute);
      router.get('/api/me', meGetRoute);
    } });
    try {
      const address = addr();
      await createPerson(db, { email: address });
      const headers = { origin: secureOrigin };
      await hs.request('POST', '/api/auth/request-code', { headers, body: { address } });
      await settlePendingMail();
      const code = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec((await latestMailTo(mailDir, address))!.text)![0];
      const res = await hs.request('POST', '/api/auth/verify-code', { headers, body: { address, code } });
      expect(res.status).toBe(200);
      expect(res.setCookie[0]).toMatch(/^__Host-session=/);
      expect(res.setCookie[0]).toMatch(/Secure/);
      const token = /^__Host-session=([^;]+)/.exec(res.setCookie[0]!)![1]!;
      expect((await hs.request('GET', '/api/me', { cookie: token })).status).toBe(200);
      hs.clock.now = new Date(hs.clock.now.getTime() + 2 * 60 * MIN);
      const renewed = await hs.request('GET', '/api/me', { cookie: token });
      expect(renewed.setCookie[0]).toMatch(/^__Host-session=/);
      for (const part of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) {
        expect(renewed.setCookie[0]).toContain(part);
      }
      const out = await hs.request('POST', '/api/auth/sign-out', { headers, cookie: token });
      expect(out.status).toBe(204);
      expect(out.setCookie[0]).toMatch(/^__Host-session=;/);
      expect((await hs.request('GET', '/api/me', { cookie: token })).status).toBe(401);
    }
    finally {
      await hs.close();
    }
  });
});
