import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { defineEventHandler, type H3Event } from 'h3';
import { IDENTITY_LIMITS } from '#modules/identity';
import { ConfigError, readAuthConfig } from '../../server/utils/auth-config';
import { buildAppRuntime, getAppDeps, getAppRuntime, setAppRuntimeForTests, startPurgeJob, startSignalsSummary } from '../../server/utils/app-deps';
import { createPool } from '../../server/database/client';
import { clientIp } from '../../server/utils/client-ip';
import { resolveRequestLocale } from '../../server/utils/request-locale';
import { clearSessionCookie, setSessionCookie } from '../../server/utils/session-cookie';
import { defineSessionHandler } from '../../server/utils/handlers';
import { createTestDb } from '../helpers/db';
import { createPerson } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';

const purgeExpiredMock = vi.hoisted(() => vi.fn(async () => ({ codes: 0, sessions: 0 })));
vi.mock('#modules/identity', async (importOriginal) => {
  const original = await importOriginal<typeof import('#modules/identity')>();
  return { ...original, purgeExpired: purgeExpiredMock };
});

const SECRET = 'x'.repeat(32);
const env = (over: Record<string, string | undefined> = {}) => ({
  AUTH_SECRET: SECRET,
  APP_BASE_URL: 'https://planner.example',
  TRUST_PROXY: 'false',
  MAIL_TRANSPORT: 'file',
  MAIL_FILE_DIR: '.data/test-mails',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:1/none',
  ...over,
});

const fakeEvent = (headers: Record<string, string>, remoteAddress?: string) =>
  ({ node: { req: { headers, socket: { remoteAddress } } } }) as unknown as H3Event;

afterEach(() => {
  setAppRuntimeForTests(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  purgeExpiredMock.mockClear();
});

describe('readAuthConfig', () => {
  it('returns the parsed configuration', () => {
    expect(readAuthConfig(env())).toMatchObject({
      secret: SECRET, baseUrl: 'https://planner.example/', secureCookies: true, trustProxy: false,
      mail: { transport: 'file' },
    });
    expect(readAuthConfig(env({ APP_BASE_URL: 'http://localhost:3000', TRUST_PROXY: 'true' })))
      .toMatchObject({ secureCookies: false, trustProxy: true });
  });

  it('accepts exactly 32 bytes, rejects 31 or a missing secret', () => {
    expect(() => readAuthConfig(env({ AUTH_SECRET: 'a'.repeat(32) }))).not.toThrow();
    expect(() => readAuthConfig(env({ AUTH_SECRET: 'a'.repeat(31) }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ AUTH_SECRET: undefined }))).toThrow(ConfigError);
  });

  it('counts bytes, not characters', () => {
    // 16 two-byte characters are 32 bytes; 31 of them minus one would be too short in bytes only if counted wrongly
    expect(() => readAuthConfig(env({ AUTH_SECRET: 'ä'.repeat(16) }))).not.toThrow();
    expect(() => readAuthConfig(env({ AUTH_SECRET: 'ä'.repeat(15) + 'a' }))).toThrow(ConfigError);
  });

  it('accepts an http base URL only for loopback hosts or development/test', () => {
    const http = (url: string, nodeEnv: string | undefined) => () => readAuthConfig(env({ APP_BASE_URL: url, NODE_ENV: nodeEnv, MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtp://u:p@h:587', MAIL_FROM: 'a@b.example' }));
    expect(http('http://example.org', 'production')).toThrow(ConfigError);
    expect(http('http://example.org', undefined)).toThrow(ConfigError);
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
      expect(http(url, 'production'), url).not.toThrow();
    }
    for (const nodeEnv of ['development', 'test']) {
      expect(http('http://example.org', nodeEnv)).not.toThrow();
    }
    for (const nodeEnv of ['production', undefined, 'development', 'test']) {
      expect(http('https://example.org', nodeEnv)).not.toThrow();
    }
  });

  it('reads the per-IP limit overrides; unset keeps the defaults', () => {
    expect(readAuthConfig(env()).limitOverrides).toEqual({});
    expect(readAuthConfig(env({ LOGIN_REQUESTS_PER_IP_PER_HOUR: '20', LOGIN_FAILURES_PER_IP_PER_HOUR: '5000' })).limitOverrides)
      .toEqual({ requestsPerIpPerHour: 20, verifyFailuresPerIpPerHour: 5000 });
    expect(readAuthConfig(env({ LOGIN_FAILURES_PER_IP_PER_HOUR: '150' })).limitOverrides).toEqual({ verifyFailuresPerIpPerHour: 150 });
  });

  it.each(['LOGIN_REQUESTS_PER_IP_PER_HOUR', 'LOGIN_FAILURES_PER_IP_PER_HOUR'])('rejects invalid values for %s', (name) => {
    for (const bad of ['19', '5001', '12.5', 'abc', '', ' ', '-30', '1e3']) {
      expect(() => readAuthConfig(env({ [name]: bad })), bad).toThrow(ConfigError);
    }
  });

  it('rejects the .env.example placeholder', () => {
    expect(() => readAuthConfig(env({ AUTH_SECRET: 'replace-me-with-openssl-rand-base64-32' }))).toThrow(ConfigError);
  });

  it('rejects an invalid URL, an invalid TRUST_PROXY and a bad mail setup as ConfigError', () => {
    expect(() => readAuthConfig(env({ APP_BASE_URL: 'not a url' }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ APP_BASE_URL: undefined }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ APP_BASE_URL: 'ftp://planner.example' }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ TRUST_PROXY: 'yes' }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ TRUST_PROXY: undefined }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ MAIL_TRANSPORT: 'carrier-pigeon' }))).toThrow(ConfigError);
    expect(() => readAuthConfig(env({ MAIL_TRANSPORT: 'smtp' }))).toThrow(ConfigError);
  });
});

describe('clientIp', () => {
  it('trustProxy true: last X-Forwarded-For entry', () => {
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '9.9.9.9, 203.0.113.7' }, '10.0.0.1'), true)).toBe('203.0.113.7');
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '2001:db8::1' }, '10.0.0.1'), true)).toBe('2001:db8::1');
  });

  it('trustProxy false: socket address, header ignored', () => {
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '203.0.113.7' }, '198.51.100.2'), false)).toBe('198.51.100.2');
    expect(clientIp(fakeEvent({}, '::ffff:198.51.100.2'), false)).toBe('::ffff:198.51.100.2');
  });

  it('gives unknown for invalid or missing values and normalises nothing else', () => {
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '1.2.3.4, evil<script>' }), true)).toBe('unknown');
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '1.2.3.4,' }), true)).toBe('unknown');
    expect(clientIp(fakeEvent({}), true)).toBe('unknown');
    expect(clientIp(fakeEvent({}, undefined), false)).toBe('unknown');
    expect(clientIp(fakeEvent({ 'x-forwarded-for': ' 203.0.113.7 ' }), true)).toBe('203.0.113.7');
    expect(clientIp(fakeEvent({ 'x-forwarded-for': '2001:DB8::1' }), true)).toBe('2001:DB8::1');
  });
});

describe('resolveRequestLocale', () => {
  const ev = (acceptLanguage?: string) => fakeEvent(acceptLanguage ? { 'accept-language': acceptLanguage } : {});

  it('a valid body locale wins over the header', () => {
    expect(resolveRequestLocale(ev('de'), 'en')).toBe('en');
  });
  it('an invalid body value falls through to the header', () => {
    expect(resolveRequestLocale(ev('de'), 'fr')).toBe('de');
    expect(resolveRequestLocale(ev('de'), 42)).toBe('de');
  });
  it('reads de-DE,de;q=0.9 as de', () => {
    expect(resolveRequestLocale(ev('de-DE,de;q=0.9'))).toBe('de');
  });
  it('gives undefined for an unsupported or missing header', () => {
    expect(resolveRequestLocale(ev('fr-FR,fr;q=0.9'))).toBeUndefined();
    expect(resolveRequestLocale(ev())).toBeUndefined();
  });
});

const db = createTestDb();
afterAll(() => db.$client.end());

describe('session cookie', () => {
  async function cookies(baseUrl: string) {
    const h = await createHttpHarness({
      db,
      baseUrl,
      routes: (router) => {
        const secure = new URL(baseUrl).protocol === 'https:';
        router.get('/set', defineEventHandler(e => setSessionCookie(e, 'tok', { secure })));
        router.get('/clear', defineEventHandler(e => clearSessionCookie(e, { secure })));
      },
    });
    try {
      return {
        set: (await h.request('GET', '/set')).setCookie[0] ?? '',
        cleared: (await h.request('GET', '/clear')).setCookie[0] ?? '',
      };
    }
    finally {
      await h.close();
    }
  }

  it('secure: __Host- name with Secure, HttpOnly, SameSite=Lax, Path=/, Max-Age 30 days, no Domain', async () => {
    const { set, cleared } = await cookies('https://planner.example');
    expect(set).toMatch(/^__Host-session=tok;/);
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${IDENTITY_LIMITS.sessionTtlMs / 1000}`]) {
      expect(set).toContain(part);
    }
    expect(set).toContain('Max-Age=2592000');
    expect(set).not.toMatch(/Domain/i);
    expect(cleared).toMatch(/^__Host-session=;/);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).toContain('Secure');
    expect(cleared).not.toMatch(/Domain/i);
  });

  it('http base URL: plain name without Secure', async () => {
    const { set, cleared } = await cookies('http://localhost:3000');
    expect(set).toMatch(/^session=tok;/);
    expect(set).not.toContain('Secure');
    expect(set).toContain('HttpOnly');
    expect(cleared).toMatch(/^session=;/);
    expect(cleared).toContain('Max-Age=0');
  });

  it('the middleware reads the cookie name that matches the configuration', async () => {
    const h = await createHttpHarness({
      db,
      baseUrl: 'https://planner.example',
      routes: router => router.get('/api/me/ping', defineSessionHandler(() => ({ ok: true }))),
    });
    try {
      const person = await createPerson(db);
      const token = await h.createSessionFor(person.id);
      expect((await h.request('GET', '/api/me/ping', { cookie: token })).status).toBe(200);
      expect((await h.request('GET', '/api/me/ping', { headers: { cookie: `session=${token}` } })).status).toBe(401);
    }
    finally {
      await h.close();
    }
  });
});

describe('composition root', () => {
  it('builds random only from crypto: two calls differ and have the requested length', () => {
    const { deps } = buildAppRuntime(env());
    const a = deps.random(32);
    const b = deps.random(32);
    expect(a).toHaveLength(32);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(deps.limits).toEqual(IDENTITY_LIMITS);
    expect(deps.baseUrl).toBe('https://planner.example/');
  });

  it('applies the per-IP limit overrides on top of IDENTITY_LIMITS', () => {
    const { deps } = buildAppRuntime(env({ LOGIN_REQUESTS_PER_IP_PER_HOUR: '600', LOGIN_FAILURES_PER_IP_PER_HOUR: '250' }));
    expect(deps.limits).toEqual({ ...IDENTITY_LIMITS, requestsPerIpPerHour: 600, verifyFailuresPerIpPerHour: 250 });
  });

  it('is memoised and starts the purge job and the signals summary once, with unreferenced timers', () => {
    vi.stubEnv('AUTH_SECRET', SECRET);
    vi.stubEnv('APP_BASE_URL', 'http://localhost:3000');
    vi.stubEnv('TRUST_PROXY', 'false');
    vi.stubEnv('MAIL_TRANSPORT', 'file');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgres://u:p@localhost:1/none');
    const spy = vi.spyOn(globalThis, 'setInterval');
    expect(getAppDeps()).toBe(getAppDeps());
    expect(getAppRuntime().deps).toBe(getAppDeps());
    const hourly = spy.mock.calls.map((c, i) => ({ ms: c[1], timer: spy.mock.results[i]!.value as NodeJS.Timeout })).filter(c => c.ms === 3_600_000);
    // purge job and signals summary, each started once
    expect(hourly).toHaveLength(2);
    expect(hourly.every(h => !h.timer.hasRef())).toBe(true);
    // plus the 1 second pool sampler
    const sampler = spy.mock.calls.map((c, i) => ({ ms: c[1], timer: spy.mock.results[i]!.value as NodeJS.Timeout })).filter(c => c.ms === 1000);
    expect(sampler).toHaveLength(1);
    expect(sampler.every(h => !h.timer.hasRef())).toBe(true);
    expect(purgeExpiredMock).toHaveBeenCalledTimes(1);
  });

  it('samples the real counters of the injected pool and reports them hourly', async () => {
    vi.useFakeTimers();
    try {
      const pool = Object.assign(createPool({ DATABASE_URL: 'postgres://u:p@localhost:1/none' }), {});
      const fake = new Proxy(pool, {
        get: (t, k) => (k === 'totalCount' ? 6 : k === 'idleCount' ? 2 : k === 'waitingCount' ? 0 : Reflect.get(t, k)),
      });
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      buildAppRuntime(env(), fake);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(info).toHaveBeenCalledWith('database pool last hour: in_use_max=4 waiting_max=0 total_max=6 max=10');
      await pool.end();
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('startPurgeJob runs at startup and then on each tick, and survives a failing purge', async () => {
    vi.useFakeTimers();
    try {
      const purge = vi.fn().mockResolvedValueOnce({ codes: 0, sessions: 0 }).mockRejectedValueOnce(new Error('db down person@example.test'));
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const timer = startPurgeJob({} as never, purge, 1000);
      expect(purge).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(purge).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(err.mock.calls)).not.toContain('person@example.test');
      expect(timer.hasRef()).toBe(false);
      clearInterval(timer);
    }
    finally {
      vi.useRealTimers();
    }
  });
});

describe('signals wiring', () => {
  it('builds signals that warn through console.warn with a fixed line', () => {
    vi.spyOn(globalThis, 'setInterval');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps } = buildAppRuntime(env());
    for (let i = 0; i < 3; i++) {
      deps.signals.record('code_locked', '203.0.113.7');
    }
    expect(warn).toHaveBeenCalledWith('login abuse signal: code_locked=3 distinct_sources=1 top_source_failures=3 window=10min');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('203.0.113.7');
  });

  it('startSignalsSummary logs hourly, only when a count is above zero, on an unreferenced timer', async () => {
    vi.useFakeTimers();
    try {
      const log = vi.fn();
      const counts = { code_locked: 0, code_expired: 0, verify_ip_limited: 0, request_limited: 0, mail_cap_reached: 0, request_error: 0 };
      const summary = vi.fn(() => ({ counts: { ...counts }, distinctSources: 0, topSourceFailures: 0 }));
      const timer = startSignalsSummary({ summary }, log, 1000);
      await vi.advanceTimersByTimeAsync(1000);
      expect(log).not.toHaveBeenCalled();
      counts.code_expired = 2;
      await vi.advanceTimersByTimeAsync(1000);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]![0]).toBe('login signals last hour: code_locked=0 code_expired=2 verify_ip_limited=0 request_limited=0 mail_cap_reached=0 request_error=0 distinct_sources=0 top_source_failures=0');
      expect(timer.hasRef()).toBe(false);
      clearInterval(timer);
    }
    finally {
      vi.useRealTimers();
    }
  });
});
