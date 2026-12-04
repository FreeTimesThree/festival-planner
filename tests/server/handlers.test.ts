import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { platformAdmin } from '../../server/database/schema';
import { TooManyRequestsError } from '#modules/identity';
import { setAppRuntimeForTests } from '../../server/utils/app-deps';
import { createProxyWarningDetector, WARNING_BEHIND_PROXY, WARNING_NO_FORWARDED } from '../../server/utils/client-ip';
import {
  defineHelperHandler, defineManagerHandler, defineOwnerHandler, definePlatformHandler, definePublicHandler, defineSessionHandler,
} from '../../server/utils/handlers';
import { createTestDb } from '../helpers/db';
import { createEvent, createMember, createPerson } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';

const db = createTestDb();
const ORIGIN = 'http://localhost:3000';
const echoSchema = z.object({ name: z.string().min(1), locale: z.string().optional() });

let h: Awaited<ReturnType<typeof createHttpHarness>>;
let eventA: { id: string };
let eventB: { id: string };
const tokens: Record<string, string> = {};

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

beforeAll(async () => {
  h = await createHttpHarness({
    db,
    proxyWatch: null,
    routes: (router) => {
      const ok = (ctx: { auth?: { person: { id: string } } | null, access?: unknown, eventId?: string }) => ({ ok: true, eventId: ctx.eventId, access: ctx.access });
      router.get('/api/auth/ping', definePublicHandler(() => ({ ok: true })));
      router.post('/api/auth/ping', definePublicHandler(() => ({ ok: true })));
      router.post('/api/auth/who', definePublicHandler({ body: echoSchema.partial() }, ctx => ({ ip: ctx.ip, locale: ctx.locale })));
      for (const [prefix, define] of [
        ['helper', defineHelperHandler], ['manager', defineManagerHandler], ['owner', defineOwnerHandler],
      ] as const) {
        router.get(`/api/${prefix}/events/:eventId/ping`, define(ok));
        router.post(`/api/${prefix}/events/:eventId/ping`, define(ok));
      }
      router.get('/api/platform/ping', definePlatformHandler(ok));
      router.get('/api/me/ping', defineSessionHandler(ok));
      router.post('/api/me/ping', defineSessionHandler(ok));
      router.post('/api/me/echo', defineSessionHandler({ body: echoSchema }, ctx => ({ body: ctx.body, sessionId: ctx.auth.sessionId })));
      router.get('/api/me/query', defineSessionHandler({ query: z.object({ n: z.coerce.number() }) }, ctx => ({ n: ctx.query.n })));
      router.get('/api/me/limited', defineSessionHandler(() => {
        throw new TooManyRequestsError(1500);
      }));
      router.get('/api/me/boom', defineSessionHandler(() => {
        throw new Error('secret detail for person@example.test');
      }));
      router.get('/api/me/nothing', defineSessionHandler(() => undefined));
    },
  });
  eventA = await createEvent(db);
  eventB = await createEvent(db);
  const people = {
    stranger: await createPerson(db),
    helperA: await createMember(db, eventA),
    helperB: await createMember(db, eventB),
    managerA: await createMember(db, eventA, { isManager: true }),
    ownerA: await createMember(db, eventA, { isOwner: true }),
    admin: await createPerson(db),
  };
  await db.insert(platformAdmin).values({ email: people.admin.email });
  for (const [name, p] of Object.entries(people)) {
    tokens[name] = await h.createSessionFor(p.id);
  }
});

afterAll(async () => {
  await h.close();
  await db.$client.end();
});
afterEach(() => warn.mockClear());

const get = (path: string, who?: string, headers?: Record<string, string>) =>
  h.request('GET', path, { cookie: who ? tokens[who] : undefined, headers });
const post = (path: string, who?: string, headers: Record<string, string> = { origin: ORIGIN }, body?: unknown) =>
  h.request('POST', path, { cookie: who ? tokens[who] : undefined, headers, body });

describe('default deny and role checks', () => {
  it('answers 401 without a cookie everywhere except /api/auth/', async () => {
    const paths = [
      `/api/helper/events/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/ping`,
      `/api/manager/events/x/ping`, `/api/owner/events/x/ping`, '/api/platform/ping', '/api/me/ping',
    ];
    for (const p of paths) {
      expect((await get(p)).status, p).toBe(401);
    }
    expect((await get('/api/auth/ping')).status).toBe(200);
    expect((await get('/api/auth/ping')).body).toEqual({ ok: true });
  });

  it('401 for a malformed or unknown session cookie', async () => {
    expect((await h.request('GET', '/api/me/ping', { cookie: 'not-a-token' })).status).toBe(401);
    expect((await h.request('GET', '/api/me/ping', { cookie: 'A'.repeat(43) })).status).toBe(401);
  });

  it('helper route: non-member 403, member 200, member of another event 403', async () => {
    const path = `/api/helper/events/${eventA.id}/ping`;
    expect((await get(path, 'stranger')).status).toBe(403);
    expect((await get(path, 'helperA')).status).toBe(200);
    expect((await get(path, 'helperB')).status).toBe(403);
    expect((await get(path, 'managerA')).status).toBe(200);
  });

  it('answers a malformed event id like a non-member', async () => {
    expect((await get('/api/helper/events/not-a-uuid/ping', 'helperA')).status).toBe(403);
  });

  it('manager route: helper 403, manager 200, owner 200', async () => {
    const path = `/api/manager/events/${eventA.id}/ping`;
    expect((await get(path, 'helperA')).status).toBe(403);
    expect((await get(path, 'managerA')).status).toBe(200);
    expect((await get(path, 'ownerA')).status).toBe(200);
  });

  it('owner route: manager 403, owner 200', async () => {
    const path = `/api/owner/events/${eventA.id}/ping`;
    expect((await get(path, 'managerA')).status).toBe(403);
    const res = await get(path, 'ownerA');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ eventId: eventA.id, access: { isOwner: true } });
  });

  it('platform route: non-admin 403, admin 200', async () => {
    expect((await get('/api/platform/ping', 'ownerA')).status).toBe(403);
    expect((await get('/api/platform/ping', 'admin')).status).toBe(200);
  });

  it('me route: any session 200', async () => {
    for (const who of Object.keys(tokens)) {
      expect((await get('/api/me/ping', who)).status, who).toBe(200);
    }
  });

  it('an empty handler result answers without a body', async () => {
    expect((await get('/api/me/nothing', 'stranger')).status).toBeLessThan(300);
  });
});

describe('origin check on writing calls', () => {
  const path = '/api/me/ping';

  it('foreign Origin 403, own origin passes', async () => {
    expect((await post(path, 'stranger', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(path, 'stranger', { origin: 'null' })).status).toBe(403);
    expect((await post(path, 'stranger', { origin: ORIGIN })).status).toBe(200);
  });

  it('without Origin: only Sec-Fetch-Site same-origin or none passes', async () => {
    expect((await post(path, 'stranger', { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    expect((await post(path, 'stranger', { 'sec-fetch-site': 'none' })).status).toBe(200);
    expect((await post(path, 'stranger', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post(path, 'stranger', { 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await post(path, 'stranger', {})).status).toBe(403);
  });

  it('Origin wins over Sec-Fetch-Site', async () => {
    expect((await post(path, 'stranger', { 'origin': 'https://evil.example', 'sec-fetch-site': 'same-origin' })).status).toBe(403);
  });

  it('holds for public routes too', async () => {
    const pub = '/api/auth/ping';
    expect((await post(pub, undefined, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(pub, undefined, {})).status).toBe(403);
    expect((await post(pub, undefined, { origin: ORIGIN })).status).toBe(200);
    expect((await post(pub, undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });

  it('holds for event-scoped routes and never applies to GET', async () => {
    const p = `/api/manager/events/${eventA.id}/ping`;
    expect((await post(p, 'managerA', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(p, 'managerA')).status).toBe(200);
    expect((await get(path, 'stranger', { 'origin': 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(200);
  });

  it('checks the origin before the session', async () => {
    expect((await post(path, undefined, { origin: 'https://evil.example' })).status).toBe(401);
  });
});

describe('middleware path matching', () => {
  it('/api/auth/ping is public, lookalikes are not', async () => {
    expect((await get('/api/auth/ping')).status).toBe(200);
    expect((await get('/api/auth/ping?x=1')).status).toBe(200);
    for (const p of ['/api/authx/ping', '/api/auth%2Fping', '/api//auth/ping', '/api/auth/../me/ping', '/api/auth', '/api/auth/', '/api/auth//ping', '/api/%zz/auth/ping']) {
      expect((await get(p)).status, p).toBe(401);
    }
  });

  it('follows the normalised target', async () => {
    // normalises to /api/auth/ping: passes the middleware, the router (which sees the raw path) answers 404
    expect((await get('/api/x/../auth/ping')).status).toBe(404);
    expect((await get('/api/me/ping')).status).toBe(401);
    expect((await get('/api/x/%2e%2e/me/ping')).status).toBe(401);
  });

  it('leaves non-API paths alone', async () => {
    expect((await get('/some/page')).status).toBe(404);
  });
});

describe('input and errors', () => {
  it('invalid body gives 400 validation_error with issues', async () => {
    const res = await post('/api/me/echo', 'stranger', { origin: ORIGIN }, { name: '' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error', issues: [expect.objectContaining({ path: ['name'] })] });
  });

  it('invalid JSON gives 400, a valid body is typed through', async () => {
    const bad = await h.request('POST', '/api/me/echo', { cookie: tokens.stranger, headers: { 'origin': ORIGIN, 'content-type': 'application/json' } });
    expect(bad.status).toBe(400);
    const ok = await post('/api/me/echo', 'stranger', { origin: ORIGIN }, { name: 'Ada' });
    expect(ok.body).toMatchObject({ body: { name: 'Ada' } });
  });

  it('validates and parses the query', async () => {
    expect((await get('/api/me/query?n=5', 'stranger')).body).toEqual({ n: 5 });
    expect((await get('/api/me/query?n=x', 'stranger')).status).toBe(400);
  });

  it('does not validate input for callers who may not call', async () => {
    expect((await post('/api/me/echo', undefined, { origin: ORIGIN }, { name: '' })).status).toBe(401);
  });

  it('TooManyRequestsError gives 429 with the minimum pause as Retry-After and no number in the body', async () => {
    const res = await get('/api/me/limited', 'stranger');
    expect(res.status).toBe(429);
    // Deliberately coarse: the minimum pause, no exact wait in header or body.
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.body).toEqual({ code: 'too_many_requests' });
  });

  it('an unexpected error gives 500 internal_error without message text', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await get('/api/me/boom', 'stranger');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ code: 'internal_error' });
    expect(JSON.stringify(err.mock.calls)).not.toContain('person@example.test');
    expect(JSON.stringify(err.mock.calls)).not.toContain('secret detail');
    err.mockRestore();
  });

  it('a wrapper checks the session itself when the middleware did not run', async () => {
    const solo = await createHttpHarness({
      db,
      middleware: false,
      routes: (router) => {
        router.get('/api/me/ping', defineSessionHandler(ctx => ({ id: ctx.auth.person.id })));
        router.get(`/api/manager/events/:eventId/ping`, defineManagerHandler(() => ({ ok: true })));
      },
    });
    try {
      expect((await solo.request('GET', '/api/me/ping')).status).toBe(401);
      const person = await createPerson(db);
      const token = await solo.createSessionFor(person.id);
      expect((await solo.request('GET', '/api/me/ping', { cookie: token })).body).toEqual({ id: person.id });
      expect((await solo.request('GET', `/api/manager/events/${eventA.id}/ping`, { cookie: token })).status).toBe(403);
    }
    finally {
      await solo.close();
    }
    setAppRuntimeForTests(h.runtime);
  });
});

describe('public context', () => {
  it('passes the socket address as ip and a locale from the header', async () => {
    const res = await post('/api/auth/who', undefined, { 'origin': ORIGIN, 'accept-language': 'de-DE,de;q=0.9' }, {});
    expect(res.body).toEqual({ ip: '127.0.0.1', locale: 'de' });
  });

  it('a valid body locale wins; invalid falls through', async () => {
    const en = await post('/api/auth/who', undefined, { 'origin': ORIGIN, 'accept-language': 'de' }, { locale: 'en' });
    expect(en.body).toMatchObject({ locale: 'en' });
    const fr = await post('/api/auth/who', undefined, { 'origin': ORIGIN, 'accept-language': 'de' }, { locale: 'fr' });
    expect(fr.body).toMatchObject({ locale: 'de' });
    const none = await post('/api/auth/who', undefined, { origin: ORIGIN }, {});
    expect(none.body).not.toHaveProperty('locale');
  });
});

describe('proxy warning through the middleware', () => {
  it('logs one fixed warning once for 50 requests from a loopback socket (TRUST_PROXY=false)', async () => {
    h.runtime.proxyWatch = createProxyWarningDetector({ trustProxy: false, log: m => console.warn(m) });
    for (let i = 0; i < 60; i++) {
      await get('/api/auth/ping');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(WARNING_BEHIND_PROXY);
    expect(String(warn.mock.calls[0]![0])).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    h.runtime.proxyWatch = null;
  });

  it('with TRUST_PROXY=true warns for missing headers, not for valid ones', async () => {
    h.runtime.config.trustProxy = true;
    h.runtime.proxyWatch = createProxyWarningDetector({ trustProxy: true, log: m => console.warn(m) });
    for (let i = 0; i < 50; i++) {
      await get('/api/auth/ping', undefined, { 'x-forwarded-for': '203.0.113.7' });
    }
    expect(warn).not.toHaveBeenCalled();
    h.runtime.proxyWatch = createProxyWarningDetector({ trustProxy: true, log: m => console.warn(m) });
    for (let i = 0; i < 50; i++) {
      await get('/api/auth/ping');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(WARNING_NO_FORWARDED);
    h.runtime.config.trustProxy = false;
    h.runtime.proxyWatch = null;
  });
});

describe('proxy warning detector', () => {
  const feed = (trustProxy: boolean, n: number, sample: (i: number) => { socketAddress?: string, forwardedFor?: string }) => {
    const log = vi.fn();
    const d = createProxyWarningDetector({ trustProxy, log });
    for (let i = 0; i < n; i++) {
      d.observe(sample(i));
    }
    return log;
  };

  it.each(['127.0.0.1', '10.0.0.5', '::1', '192.168.1.2', '172.16.0.1', 'fd12:3456::1', '::ffff:10.0.0.5'])(
    'TRUST_PROXY=false: 50 requests from %s warn exactly once', (socketAddress) => {
      const log = feed(false, 120, () => ({ socketAddress }));
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(WARNING_BEHIND_PROXY);
    });

  it('TRUST_PROXY=false: public addresses do not warn', () => {
    expect(feed(false, 120, () => ({ socketAddress: '203.0.113.9' }))).not.toHaveBeenCalled();
    expect(feed(false, 120, () => ({ socketAddress: '2001:db8::1' }))).not.toHaveBeenCalled();
    expect(feed(false, 120, () => ({ socketAddress: '172.32.0.1' }))).not.toHaveBeenCalled();
  });

  it('TRUST_PROXY=true: missing or invalid header warns once, valid entries do not', () => {
    expect(feed(true, 120, () => ({ socketAddress: '127.0.0.1' }))).toHaveBeenCalledTimes(1);
    expect(feed(true, 120, () => ({ forwardedFor: 'garbage' }))).toHaveBeenCalledTimes(1);
    expect(feed(true, 120, () => ({ forwardedFor: '203.0.113.7' }))).not.toHaveBeenCalled();
    expect(feed(true, 120, () => ({ forwardedFor: '1.2.3.4, 203.0.113.7' }))).not.toHaveBeenCalled();
  });

  it('mixed traffic below the majority threshold does not warn', () => {
    expect(feed(false, 50, i => ({ socketAddress: i % 2 ? '127.0.0.1' : '203.0.113.9' }))).not.toHaveBeenCalled();
    expect(feed(true, 50, i => ({ forwardedFor: i % 2 ? undefined : '203.0.113.7' }))).not.toHaveBeenCalled();
  });

  it('does nothing before the window is full', () => {
    expect(feed(false, 49, () => ({ socketAddress: '127.0.0.1' }))).not.toHaveBeenCalled();
  });

  it('the warning text contains no address', () => {
    for (const text of [WARNING_BEHIND_PROXY, WARNING_NO_FORWARDED]) {
      expect(text).not.toMatch(/\d+\.\d+\.\d+\.\d+|::/);
      expect(text).toContain('TRUST_PROXY');
    }
  });
});
