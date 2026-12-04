// Login simulation for a shared network (festival morning): many helpers sign in from one public IP.
// Real HTTP stack, real routes, file mail adapter, real database, test clock, no-op sleep, TRUST_PROXY=true.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { count, inArray } from 'drizzle-orm';
import { loginCode, session } from '../../server/database/schema';
import { ABUSE_SIGNAL, createAbuseSignals, createRateLimiter, IDENTITY_LIMITS, settlePendingMail } from '#modules/identity';
import { formatSignalsSummary } from '#modules/identity/entities';
import { ABUSE_THRESHOLDS } from '#modules/identity/config';
import { createFileMailer } from '#modules/messaging/outbound/file';
import requestCodeRoute from '../../server/api/auth/request-code.post';
import verifyCodeRoute from '../../server/api/auth/verify-code.post';
import signOutRoute from '../../server/api/auth/sign-out.post';
import meGetRoute from '../../server/api/me/index.get';
import { createTestDb } from '../helpers/db';
import { createEvent, createMember } from '../helpers/factories';
import { createHttpHarness } from '../helpers/http';
import { createMailbox } from '../helpers/mail';

const db = createTestDb(8);
const ORIGIN = 'http://localhost:3000';
const MIN = 60_000;
const BATCH = 25;
const TIMEOUT = 60_000;

let h: Awaited<ReturnType<typeof createHttpHarness>>;
let mailDir: string;
let mailbox: ReturnType<typeof createMailbox>;
let event: { id: string };

interface Helper { id: string, address: string }

// Everything that must never appear in a log line (addresses, IPs, codes), lowercased.
let secrets: Set<string>;
let logged: string[];
let warnings: string[];
let signals: ReturnType<typeof createAbuseSignals>;
const stats = { status429: 0, retryAfter: 0, verifyCalls: 0 };

beforeAll(async () => {
  mailDir = await mkdtemp(join(tmpdir(), 'login-briefing-'));
  mailbox = createMailbox(mailDir);
  h = await createHttpHarness({
    db,
    trustProxy: true,
    proxyWatch: null,
    mailer: createFileMailer(mailDir),
    routes: (router) => {
      router.post('/api/auth/request-code', requestCodeRoute);
      router.post('/api/auth/verify-code', verifyCodeRoute);
      router.post('/api/auth/sign-out', signOutRoute);
      router.get('/api/me', meGetRoute);
    },
  });
  event = await createEvent(db);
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
  secrets = new Set();
  logged = [];
  warnings = [];
  stats.status429 = 0;
  stats.retryAfter = 0;
  stats.verifyCalls = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(format(...args)));
  }
  // The same wiring as production: counters-only lines go to the console.
  signals = createAbuseSignals({
    now: () => h.clock.now,
    log: (line) => {
      warnings.push(line);
      console.warn(line);
    },
    thresholds: ABUSE_THRESHOLDS,
  });
  h.deps.signals = signals;
});

afterEach(() => {
  const lines = logged.map(l => l.toLowerCase());
  vi.restoreAllMocks();
  for (const secret of secrets) {
    expect(lines.filter(l => l.includes(secret)), 'a log line contains a secret value').toEqual([]);
  }
});

const advance = (ms: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + ms);
};

function track(...values: string[]) {
  for (const v of values) {
    secrets.add(v.toLowerCase());
  }
}

function note(res: { status: number, headers: Headers }) {
  if (res.status === 429) {
    stats.status429++;
  }
  if (res.headers.has('retry-after')) {
    stats.retryAfter++;
  }
}

async function requestCode(address: string, ip: string) {
  track(address, ip);
  const res = await h.request('POST', '/api/auth/request-code', {
    headers: { 'origin': ORIGIN, 'x-forwarded-for': ip },
    body: { address },
  });
  note(res);
  return res;
}

async function verify(address: string, code: string, ip: string, cookie?: string) {
  track(address, ip, code, code.replace('-', ''));
  stats.verifyCalls++;
  const res = await h.request('POST', '/api/auth/verify-code', {
    headers: { 'origin': ORIGIN, 'x-forwarded-for': ip },
    body: { address, code },
    cookie,
  });
  note(res);
  return res;
}

const me = (cookie: string) => h.request('GET', '/api/me', { cookie });

async function codeFor(address: string): Promise<string> {
  await settlePendingMail();
  const mail = await mailbox.latestTo(address);
  const code = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(mail!.text)![0];
  track(code, code.replace('-', ''));
  return code;
}

const wrongCodeFor = (code: string) => (code.startsWith('2') ? '3' : '2') + code.slice(1);

function tokenOf(res: { setCookie: string[] }): string {
  return /^session=([^;]+)/.exec(res.setCookie[0]!)![1]!;
}

async function makeHelpers(n: number): Promise<Helper[]> {
  const people = await Promise.all(Array.from({ length: n }, () => createMember(db, event)));
  return people.map(p => ({ id: p.id, address: p.email }));
}

async function inBatches<T>(items: T[], fn: (item: T, index: number) => Promise<void>, between?: () => void) {
  for (let i = 0; i < items.length; i += BATCH) {
    await Promise.all(items.slice(i, i + BATCH).map((item, j) => fn(item, i + j)));
    between?.();
  }
}

/** Requests, optionally enters a wrong code first, verifies and checks the profile. */
async function signIn(helper: Helper, opts: { requestIp: string, verifyIp?: string, typo?: boolean }): Promise<string> {
  expect((await requestCode(helper.address, opts.requestIp)).status).toBe(202);
  const code = await codeFor(helper.address);
  const verifyIp = opts.verifyIp ?? opts.requestIp;
  if (opts.typo) {
    const bad = await verify(helper.address, wrongCodeFor(code), verifyIp);
    expect(bad.status).toBe(401);
    expect(bad.body).toEqual({ code: 'invalid_code' });
  }
  const res = await verify(helper.address, code, verifyIp);
  expect(res.status).toBe(200);
  const token = tokenOf(res);
  const profile = await me(token);
  expect(profile.status).toBe(200);
  expect(profile.body).toMatchObject({ email: helper.address });
  return token;
}

async function expectSessionsAndCodes(helpers: Helper[], codes: number) {
  const ids = helpers.map(p => p.id);
  const addresses = helpers.map(p => p.address);
  const [sessions] = await db.select({ n: count() }).from(session).where(inArray(session.personId, ids));
  const [codeRows] = await db.select({ n: count() }).from(loginCode).where(inArray(loginCode.address, addresses));
  expect(sessions!.n).toBe(helpers.length);
  expect(codeRows!.n).toBe(codes);
}

const NO_SIGNALS = Object.fromEntries(Object.values(ABUSE_SIGNAL).map(s => [s, 0]));

describe('login simulation: shared network', () => {
  it('1. briefing: 200 helpers from one IP within 20 minutes, 10 percent with a typo', async () => {
    const helpers = await makeHelpers(200);
    const ip = '203.0.113.10';
    const tokens = new Set<string>();
    await inBatches(helpers, async (helper, i) => {
      tokens.add(await signIn(helper, { requestIp: ip, typo: i % 10 === 0 }));
    }, () => advance(2.5 * MIN));

    expect(tokens.size).toBe(200);
    expect(stats.status429).toBe(0);
    expect(stats.retryAfter).toBe(0);
    expect(stats.verifyCalls).toBe(200 + 20);
    await expectSessionsAndCodes(helpers, 200);
    expect(signals.summary().counts).toEqual(NO_SIGNALS);
    expect(warnings).toEqual([]);
    process.stdout.write(`[briefing] ${formatSignalsSummary(signals.summary())}\n`);
  }, TIMEOUT);

  it('2. late mail: all codes expire before use, the failures do not block the network', async () => {
    const helpers = await makeHelpers(200);
    const ip = '203.0.113.20';
    const first = new Map<string, string>();
    await inBatches(helpers, async (helper) => {
      expect((await requestCode(helper.address, ip)).status).toBe(202);
      first.set(helper.address, await codeFor(helper.address));
    });
    advance(6 * MIN); // every code is expired now
    await inBatches(helpers, async (helper) => {
      const res = await verify(helper.address, first.get(helper.address)!, ip);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: 'invalid_code' });
    });
    expect(signals.summary().counts[ABUSE_SIGNAL.CODE_EXPIRED]).toBe(200);

    // The first fresh attempt from the same IP is accepted.
    const [head, ...rest] = helpers;
    const token = await signIn(head!, { requestIp: ip });
    expect(token).toBeTruthy();
    expect(signals.summary().counts[ABUSE_SIGNAL.VERIFY_IP_LIMITED]).toBe(0);

    await inBatches(rest, async (helper) => {
      await signIn(helper, { requestIp: ip });
    });

    const counts = signals.summary().counts;
    expect(counts[ABUSE_SIGNAL.CODE_EXPIRED]).toBe(200);
    expect(counts[ABUSE_SIGNAL.CODE_LOCKED]).toBe(0);
    expect(counts[ABUSE_SIGNAL.VERIFY_IP_LIMITED]).toBe(0);
    expect(counts[ABUSE_SIGNAL.REQUEST_LIMITED]).toBe(0);
    expect(stats.status429).toBe(0);
    expect(stats.retryAfter).toBe(0);
    // All events happen at one simulated instant: one 10 minute window, one warning.
    expect(warnings.filter(w => w.startsWith('login abuse signal: code_expired='))).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    await expectSessionsAndCodes(helpers, 400);
    process.stdout.write(`[late mail] ${formatSignalsSummary(signals.summary())}\n`);
  }, TIMEOUT);

  it('3. attacker next to normal users: the budget stops the attacker only', async () => {
    const attackerIp = '198.51.100.7';
    const victimIp = '192.0.2.50';
    const normalIp = '203.0.113.30';
    const victims = await makeHelpers(150);
    const victimCodes = new Map<string, string>();
    await inBatches(victims, async (victim, i) => {
      expect((await requestCode(victim.address, `192.0.2.${1 + (i % 40)}`)).status).toBe(202);
      victimCodes.set(victim.address, await codeFor(victim.address));
    });
    const normal = await makeHelpers(50);

    const attackerAnswers: { status: number, body: unknown, cookies: string[] }[] = [];
    const attack = async () => {
      // One after the other: the budget is checked before and counted after each guess.
      for (const victim of victims) {
        const res = await verify(victim.address, wrongCodeFor(victimCodes.get(victim.address)!), attackerIp);
        attackerAnswers.push({ status: res.status, body: res.body, cookies: res.setCookie });
      }
    };
    await Promise.all([
      attack(),
      inBatches(normal, async (helper) => {
        await signIn(helper, { requestIp: normalIp });
      }),
    ]);

    // Every answer is the plain 401, also after the budget (100 counted wrong guesses).
    expect(attackerAnswers).toHaveLength(150);
    for (const a of attackerAnswers) {
      expect(a).toEqual({ status: 401, body: { code: 'invalid_code' }, cookies: [] });
    }
    expect(signals.summary().counts[ABUSE_SIGNAL.VERIFY_IP_LIMITED]).toBe(50);

    // Even a correct code is refused from the attacker IP once the budget is used up ...
    const victim0 = victims[0]!;
    const refused = await verify(victim0.address, victimCodes.get(victim0.address)!, attackerIp);
    expect(refused.status).toBe(401);
    expect(refused.body).toEqual({ code: 'invalid_code' });
    expect(refused.setCookie).toEqual([]);
    expect(signals.summary().counts[ABUSE_SIGNAL.VERIFY_IP_LIMITED]).toBe(51);

    // ... and the attacked addresses are not locked out: their own codes work from another IP.
    await inBatches(victims, async (victim) => {
      const res = await verify(victim.address, victimCodes.get(victim.address)!, victimIp);
      expect(res.status).toBe(200);
      expect((await me(tokenOf(res))).status).toBe(200);
    });

    const summary = signals.summary();
    expect(summary.counts[ABUSE_SIGNAL.CODE_LOCKED]).toBe(0);
    expect(summary.counts[ABUSE_SIGNAL.REQUEST_LIMITED]).toBe(0);
    expect(summary.distinctSources).toBe(1);
    expect(summary.topSourceFailures).toBe(51);
    expect(stats.status429).toBe(0);
    expect(warnings.filter(w => w.startsWith('login abuse signal: verify_ip_limited='))).toHaveLength(1);
    await expectSessionsAndCodes([...victims, ...normal], 200);
    process.stdout.write(`[attacker] ${formatSignalsSummary(summary)}\n`);
  }, TIMEOUT);

  it('4. several networks and mobile hopping, 30 expired codes', async () => {
    const helpers = await makeHelpers(100);
    const networkIp = (i: number) => `203.0.113.${100 + (i % 10)}`;
    // every third helper verifies from an IP that never requested anything (phone changing network)
    const hopIp = (i: number) => `198.51.100.${1 + i}`;
    const verifyIp = (i: number) => (i % 3 === 0 ? hopIp(i) : networkIp(i));
    const expiring = new Set(helpers.filter((_, i) => i % 10 < 3).map(p => p.address)); // 30
    expect(expiring.size).toBe(30);

    const codes = new Map<string, string>();
    await inBatches(helpers, async (helper, i) => {
      expect((await requestCode(helper.address, networkIp(i))).status).toBe(202);
      codes.set(helper.address, await codeFor(helper.address));
    });
    // the 70 others verify in time
    await inBatches(helpers.map((p, i) => ({ p, i })).filter(({ p }) => !expiring.has(p.address)), async ({ p, i }) => {
      const res = await verify(p.address, codes.get(p.address)!, verifyIp(i));
      expect(res.status).toBe(200);
      expect((await me(tokenOf(res))).body).toMatchObject({ email: p.address });
    });
    advance(6 * MIN);
    const late = helpers.map((p, i) => ({ p, i })).filter(({ p }) => expiring.has(p.address));
    await inBatches(late, async ({ p, i }) => {
      const res = await verify(p.address, codes.get(p.address)!, verifyIp(i));
      expect(res.status).toBe(401);
    });
    const afterExpiry = signals.summary();
    expect(afterExpiry.counts[ABUSE_SIGNAL.CODE_EXPIRED]).toBe(30);
    await inBatches(late, async ({ p, i }) => {
      await signIn(p, { requestIp: networkIp(i), verifyIp: verifyIp(i) });
    });

    const summary = signals.summary();
    expect(summary.counts[ABUSE_SIGNAL.CODE_EXPIRED]).toBe(30);
    expect(summary.counts[ABUSE_SIGNAL.VERIFY_IP_LIMITED]).toBe(0);
    expect(summary.counts[ABUSE_SIGNAL.REQUEST_LIMITED]).toBe(0);
    // Hopping inflates the distinct sources compared with the people involved (expected, documented).
    expect(summary.distinctSources).toBeGreaterThanOrEqual(10);
    expect(summary.topSourceFailures).toBeLessThanOrEqual(10);
    expect(stats.status429).toBe(0);
    await expectSessionsAndCodes(helpers, 130);
    process.stdout.write(`[hopping] ${formatSignalsSummary(summary)}\n`);
  }, TIMEOUT);

  it('5. quiet case: 20 helpers, no signal and no warning', async () => {
    const helpers = await makeHelpers(20);
    await inBatches(helpers, async (helper) => {
      await signIn(helper, { requestIp: '203.0.113.77' });
    });
    expect(signals.size()).toEqual({ events: 0, sources: 0 });
    expect(signals.summary().counts).toEqual(NO_SIGNALS);
    expect(warnings).toEqual([]);
    expect(logged).toEqual([]);
    expect(stats.status429).toBe(0);
    await expectSessionsAndCodes(helpers, 20);
  }, TIMEOUT);

  describe('6. two devices, one person', () => {
    it.each([
      ['different IPs', '203.0.113.90', '198.51.100.90'],
      ['the same IP', '203.0.113.91', '203.0.113.91'],
    ])('laptop and phone side by side (%s)', async (_label, laptopIp, phoneIp) => {
      const [helper] = await makeHelpers(1);
      const { id, address } = helper!;

      expect((await requestCode(address, laptopIp)).status).toBe(202);
      const laptopCode = await codeFor(address);
      const laptop = await verify(address, laptopCode, laptopIp);
      expect(laptop.status).toBe(200);
      const laptopToken = tokenOf(laptop);

      advance(IDENTITY_LIMITS.minPauseMs + 1000);
      expect((await requestCode(address, phoneIp)).status).toBe(202);
      const phoneCode = await codeFor(address);
      expect(phoneCode).not.toBe(laptopCode);

      // single use: the laptop's code does not work on the phone
      const reused = await verify(address, laptopCode, phoneIp);
      expect(reused.status).toBe(401);
      expect(reused.body).toEqual({ code: 'invalid_code' });
      expect(reused.setCookie).toEqual([]);

      const phone = await verify(address, phoneCode, phoneIp);
      expect(phone.status).toBe(200);
      const phoneToken = tokenOf(phone);
      expect(phoneToken).not.toBe(laptopToken);

      const [rows] = await db.select({ n: count() }).from(session).where(inArray(session.personId, [id]));
      expect(rows!.n).toBe(2);
      expect((await me(laptopToken)).status).toBe(200);
      expect((await me(phoneToken)).status).toBe(200);

      const out = await h.request('POST', '/api/auth/sign-out', { headers: { 'origin': ORIGIN, 'x-forwarded-for': laptopIp }, cookie: laptopToken });
      expect(out.status).toBe(204);
      expect((await me(phoneToken)).status).toBe(200);
      expect((await me(laptopToken)).status).toBe(401);
      expect(stats.status429).toBe(0);
    }, TIMEOUT);
  });
});
