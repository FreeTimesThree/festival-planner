import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { loginCode, ownerAllowlist, person, platformAdmin } from '../../../server/database/schema';
import { ValidationError } from '#shared/errors';
import { LOCALE } from '#shared/domain/locale';
import { MAIL_PRIORITY, MAIL_SENDER, MAIL_STATUS, type MailMessage, type Mailer } from '#modules/messaging';
import { ABUSE_SIGNAL, requestCode, settlePendingMail, TooManyRequestsError, verifyCode, VERIFY_FAILURE, type IdentityDeps } from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createRateLimiter, hashCode, ipLimiterKey, normalizeCode } from '#modules/identity/entities';
import { createTestDb } from '../../helpers/db';
import { createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';
import { noLoginMailCap } from '../../helpers/login-mails';

const db = createTestDb();
afterAll(() => db.$client.end());
afterEach(() => vi.restoreAllMocks());

const SECRET = 'test-secret';
const T0 = new Date('2026-06-01T12:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const addr = () => `${randomUUID()}@example.test`;

function setup(over: Partial<IdentityDeps> = {}, status: 'sent' | 'failed' = 'sent') {
  let now = T0;
  const sent: { message: MailMessage, priority: string, sender?: string, at: Date }[] = [];
  const mailer: Mailer = {
    async send(message, { priority, sender }) {
      sent.push({ message, priority, sender, at: now });
      return { status: status === 'sent' ? MAIL_STATUS.SENT : MAIL_STATUS.FAILED, reason: 'smtp down' };
    },
  };
  let n = 0;
  const deps: IdentityDeps = {
    db,
    clock: () => now,
    mailer,
    limiter: createRateLimiter(() => now),
    loginMails: noLoginMailCap,
    signals: createRecordingSignals(),
    secret: SECRET,
    limits: { ...IDENTITY_LIMITS },
    baseUrl: 'https://example.test',
    random: () => new Uint8Array(8).fill(++n),
    sleep: async () => {},
    ...over,
  };
  return { deps, sent, advance(ms: number) {
    now = new Date(now.getTime() + ms);
  } };
}

/** Captures every console method and both process streams until `vi.restoreAllMocks()`. */
function captureConsole() {
  const out: string[] = [];
  const stream = (c: unknown) => {
    out.push(String(c));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(stream);
  vi.spyOn(process.stderr, 'write').mockImplementation(stream);
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void out.push(args.map(String).join(' ')));
  }
  return { text: () => out.join('\n') };
}

const rows = (address: string) => db.select().from(loginCode).where(eq(loginCode.address, address));
const codeOf = (m: MailMessage) => normalizeCode(/[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(m.text)![0])!;

describe('requestCode: known addresses', () => {
  it.each(['person', 'allowlist', 'admin'])('sends one immediate mail for %s', async (kind) => {
    const address = addr();
    if (kind === 'person') {
      await createPerson(db, { email: address });
    }
    if (kind === 'allowlist') {
      await db.insert(ownerAllowlist).values({ email: address });
    }
    if (kind === 'admin') {
      await db.insert(platformAdmin).values({ email: address });
    }
    const { deps, sent } = setup();
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(1);
    await settlePendingMail();
    expect(sent[0]!.priority).toBe(MAIL_PRIORITY.IMMEDIATE);
    await settlePendingMail();
    expect(sent[0]!.message.to).toBe(address);
    const all = await rows(address);
    expect(all).toHaveLength(1);
    const row = all[0];
    await settlePendingMail();
    expect(row!.codeHash).toBe(hashCode(SECRET, address, codeOf(sent[0]!.message)));
    expect(row!.expiresAt.getTime()).toBe(T0.getTime() + IDENTITY_LIMITS.codeTtlMs);
  });

  it('normalises address variants', async () => {
    const base = randomUUID();
    const plain = `${base}+tag@example.test`;
    await createPerson(db, { email: plain });
    const { deps, sent } = setup();
    await requestCode(deps, { ip: null, address: `  ${base.toUpperCase()}+TAG@Example.TEST ` });
    await settlePendingMail();
    expect(sent[0]!.message.to).toBe(plain);
    expect(await rows(plain)).toHaveLength(1);
  });

  it('invalid addresses throw ValidationError', async () => {
    const { deps, sent } = setup();
    for (const address of ['', 'nope', 'a@', 'x'.repeat(260) + '@example.test']) {
      await expect(requestCode(deps, { ip: null, address })).rejects.toBeInstanceOf(ValidationError);
    }
    await settlePendingMail();
    expect(sent).toHaveLength(0);
  });

  it('a request after the fresh window invalidates the first code', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, advance } = setup();
    await requestCode(deps, { ip: null, address });
    advance(IDENTITY_LIMITS.freshCodeWindowMs);
    await requestCode(deps, { ip: null, address });
    const all = await rows(address);
    expect(all).toHaveLength(2);
    expect(all.filter(r => r.invalidatedAt === null)).toHaveLength(1);
    expect(all.filter(r => r.invalidatedAt !== null)).toHaveLength(1);
  });
});

describe('requestCode: unknown addresses', () => {
  it('returns the same, sends nothing, writes nothing', async () => {
    const address = addr();
    const { deps, sent } = setup();
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(0);
    expect(await rows(address)).toHaveLength(0);
  });
});

describe('requestCode: limits', () => {
  async function refusal(promise: Promise<unknown>) {
    const e = await promise.then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(TooManyRequestsError);
    return e as TooManyRequestsError;
  }

  it('pause: same refusal for known and unknown, allowed again after the window', async () => {
    const known = addr();
    const unknown = addr();
    await createPerson(db, { email: known });
    // the fresh-code window is switched off here: this test is about the pause
    const { deps, advance, sent } = setup({ limits: { ...IDENTITY_LIMITS, freshCodeWindowMs: 1 } });
    await requestCode(deps, { ip: null, address: known });
    await requestCode(deps, { ip: null, address: unknown });
    advance(10_000);
    const a = await refusal(requestCode(deps, { ip: null, address: known }));
    const b = await refusal(requestCode(deps, { ip: null, address: unknown }));
    expect(a.code).toBe(b.code);
    expect(a.retryAfterMs).toBe(50_000);
    expect(b.retryAfterMs).toBe(50_000);
    await settlePendingMail();
    expect(sent).toHaveLength(1);
    advance(50_000);
    await requestCode(deps, { ip: null, address: known });
    await settlePendingMail();
    expect(sent).toHaveLength(2);
  });

  it('hourly: the 13th request is refused, for known and unknown alike', async () => {
    for (const isKnown of [true, false]) {
      const address = addr();
      if (isKnown) {
        await createPerson(db, { email: address });
      }
      const { deps, advance } = setup();
      for (let i = 0; i < 12; i++) {
        await requestCode(deps, { ip: null, address });
        advance(MIN + 1);
      }
      const e = await refusal(requestCode(deps, { ip: null, address }));
      expect(e.retryAfterMs).toBeGreaterThan(0);
      expect(e.retryAfterMs).toBeLessThanOrEqual(60 * MIN);
      advance(e.retryAfterMs);
      await requestCode(deps, { ip: null, address });
    }
  });

  it('IP: 600 requests for 600 different addresses pass, the 601st from one IP is refused', async () => {
    expect(IDENTITY_LIMITS.requestsPerIpPerHour).toBe(600);
    const { deps } = setup();
    for (let i = 0; i < 600; i++) {
      await requestCode(deps, { address: addr(), ip: '1.2.3.4' });
    }
    await refusal(requestCode(deps, { address: addr(), ip: '1.2.3.4' }));
    await requestCode(deps, { address: addr(), ip: '1.2.3.5' });
    await requestCode(deps, { ip: null, address: addr() });
  });

  it('an IP refusal does not burn the address budget', async () => {
    const address = addr();
    const { deps } = setup({ limits: { ...IDENTITY_LIMITS, requestsPerIpPerHour: 1 } });
    await requestCode(deps, { address: addr(), ip: '9.9.9.9' });
    await refusal(requestCode(deps, { address, ip: '9.9.9.9' }));
    await requestCode(deps, { address, ip: '9.9.9.8' });
  });

  it('honours injected limits', async () => {
    const address = addr();
    const { deps, advance } = setup({ limits: { ...IDENTITY_LIMITS, minPauseMs: 1000, requestsPerAddressPerHour: 2 } });
    await requestCode(deps, { ip: null, address });
    advance(1000);
    await requestCode(deps, { ip: null, address });
    advance(1000);
    await refusal(requestCode(deps, { ip: null, address }));
  });
});

describe('requestCode: collisions and mail failures', () => {
  it('draws again when the hash exists', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const draws = [new Uint8Array(8).fill(1), new Uint8Array(8).fill(1), new Uint8Array(8).fill(2)];
    const { deps, advance, sent } = setup({ random: () => draws.shift() ?? new Uint8Array(8).fill(9) });
    await requestCode(deps, { ip: null, address });
    advance(2 * MIN);
    await requestCode(deps, { ip: null, address });
    // first call used draw 1, second call collided with it (even though invalidated) and used draw 2
    const all = await rows(address);
    expect(all).toHaveLength(2);
    expect(new Set(all.map(r => r.codeHash)).size).toBe(2);
    await settlePendingMail();
    expect(sent).toHaveLength(2);
    await settlePendingMail();
    expect(all.find(r => r.invalidatedAt === null)!.codeHash).toBe(hashCode(SECRET, address, codeOf(sent[1]!.message)));
  });

  it('five collisions answer accepted, log a fixed text and keep the first code', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, advance } = setup({ random: () => new Uint8Array(8).fill(1) });
    await requestCode(deps, { ip: null, address });
    advance(2 * MIN);
    const logs = captureConsole();
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    expect(logs.text()).toContain('login code request failed: Error');
    expect(logs.text()).not.toContain(address);
    // the transaction rolled back: the first code is still open
    expect((await rows(address)).filter(r => r.invalidatedAt === null)).toHaveLength(1);
  });

  it('a failed mail still answers accepted', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps } = setup({}, 'failed');
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
  });
});

describe('requestCode: mail language', () => {
  const subjectOf = async (setupFn: () => Promise<string>, locale?: 'de' | 'en') => {
    const address = await setupFn();
    const { deps, sent } = setup();
    await requestCode(deps, { ip: null, address, locale });
    await settlePendingMail();
    return sent[0]!.message.subject;
  };
  const mk = async (loc: 'de' | 'en' | null, kind: 'person' | 'allow' | 'none') => {
    const address = addr();
    if (kind === 'person') {
      await createPerson(db, { email: address, locale: loc });
    }
    else {
      await db.insert(ownerAllowlist).values({ email: address });
    }
    return address;
  };

  it('uses person locale, then request locale, then German', async () => {
    const en = await subjectOf(() => mk(LOCALE.EN, 'person'), LOCALE.DE);
    const de = await subjectOf(() => mk(LOCALE.DE, 'person'), LOCALE.EN);
    expect(en).not.toBe(de);
    expect(await subjectOf(() => mk(null, 'person'), LOCALE.EN)).toBe(en);
    expect(await subjectOf(() => mk(null, 'person'), LOCALE.DE)).toBe(de);
    expect(await subjectOf(() => mk(null, 'allow'), LOCALE.EN)).toBe(en);
    expect(await subjectOf(() => mk(null, 'allow'), LOCALE.DE)).toBe(de);
    expect(await subjectOf(() => mk(null, 'allow'))).toBe(de);
    expect(await subjectOf(() => mk(null, 'person'))).toBe(de);
  });
});

describe('requestCode: no leaks', () => {
  it('writes neither address nor code to stdout, stderr or console', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const logs = captureConsole();
    const { deps, sent } = setup({}, 'failed');
    await requestCode(deps, { ip: null, address });
    await requestCode(deps, { ip: null, address: addr() });
    await settlePendingMail();
    const text = logs.text();
    vi.restoreAllMocks();
    await settlePendingMail();
    const code = codeOf(sent[0]!.message);
    expect(text).toContain('login code mail failed');
    expect(text).not.toContain(address);
    expect(text).not.toContain(code);
    await settlePendingMail();
    expect(text).not.toContain(sent[0]!.message.text.match(/[0-9A-Z]{4}-[0-9A-Z]{4}/)![0]);
  });
});

describe('requestCode: fresh code and mail cap', () => {
  it('a second request within the window creates nothing, sends nothing, and the first code still verifies', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, sent, advance } = setup();
    await requestCode(deps, { ip: null, address });
    advance(IDENTITY_LIMITS.minPauseMs);
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(1);
    const all = await rows(address);
    expect(all).toHaveLength(1);
    expect(all[0]!.invalidatedAt).toBeNull();
    await settlePendingMail();
    const result = await verifyCode(deps, { ip: null, address, code: codeOf(sent[0]!.message) });
    expect(result.ok).toBe(true);
  });

  it('after the window a new request invalidates the old code and mails a new one', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, sent, advance } = setup();
    await requestCode(deps, { ip: null, address });
    advance(IDENTITY_LIMITS.freshCodeWindowMs);
    await requestCode(deps, { ip: null, address });
    await settlePendingMail();
    expect(sent).toHaveLength(2);
    await settlePendingMail();
    const old = await verifyCode(deps, { ip: null, address, code: codeOf(sent[0]!.message) });
    expect(old).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    await settlePendingMail();
    expect((await verifyCode(deps, { ip: null, address, code: codeOf(sent[1]!.message) })).ok).toBe(true);
  });

  it('the fourth code within an hour is not created or mailed; after the hour it works again', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, sent, advance } = setup();
    const step = IDENTITY_LIMITS.freshCodeWindowMs;
    for (let i = 0; i < 3; i++) {
      await requestCode(deps, { ip: null, address });
      advance(step);
    }
    await settlePendingMail();
    expect(sent).toHaveLength(3);
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(3);
    expect(await rows(address)).toHaveLength(3);
    // the first mail was at T0; its hour is over at T0 + 60 min
    advance(60 * MIN - 3 * step);
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(4);
  });

  it('ten parallel requests with separate limiters leave one open code and one mail', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const parallelDb = createTestDb(10);
    try {
      const sent: MailMessage[] = [];
      const results = await Promise.all(Array.from({ length: 10 }, () => {
        const { deps } = setup({
          db: parallelDb,
          limiter: createRateLimiter(() => T0),
          mailer: { send: async (m) => {
            sent.push(m);
            return { status: MAIL_STATUS.SENT };
          } },
        });
        return requestCode(deps, { ip: null, address });
      }));
      expect(results).toEqual(Array.from({ length: 10 }, () => ({ accepted: true })));
      await settlePendingMail();
      expect(sent).toHaveLength(1);
      const all = await rows(address);
      expect(all).toHaveLength(1);
      expect(all.filter(r => r.invalidatedAt === null)).toHaveLength(1);
    }
    finally {
      await parallelDb.$client.end();
    }
  });
});

describe('requestCode: ip', () => {
  it('null skips the IP check', async () => {
    const { deps } = setup({ limits: { ...IDENTITY_LIMITS, requestsPerIpPerHour: 1 } });
    for (let i = 0; i < 3; i++) {
      await requestCode(deps, { ip: null, address: addr() });
    }
  });

  it('addresses of one IPv6 /64 and the mapped form share the budget', async () => {
    const { deps } = setup({ limits: { ...IDENTITY_LIMITS, requestsPerIpPerHour: 1 } });
    await requestCode(deps, { ip: '2001:db8:1:2::1', address: addr() });
    await expect(requestCode(deps, { ip: '2001:db8:1:2:ffff::9', address: addr() })).rejects.toBeInstanceOf(TooManyRequestsError);
    await requestCode(deps, { ip: '2001:db8:1:3::1', address: addr() });
    await requestCode(deps, { ip: '1.2.3.4', address: addr() });
    await expect(requestCode(deps, { ip: '::ffff:1.2.3.4', address: addr() })).rejects.toBeInstanceOf(TooManyRequestsError);
    await requestCode(deps, { ip: 'a.b.c.d', address: addr() });
    await expect(requestCode(deps, { ip: 'x'.repeat(200), address: addr() })).rejects.toBeInstanceOf(TooManyRequestsError);
  });
});

describe('requestCode: locale safety', () => {
  it('an invalid stored locale falls back to the request locale, an invalid request locale to the default', async () => {
    const mkFr = async () => (await db.insert(person).values({ email: addr(), locale: 'fr' as 'de' }).returning())[0]!.email;
    const a = setup();
    await requestCode(a.deps, { ip: null, address: await mkFr(), locale: LOCALE.EN });
    await settlePendingMail();
    expect(a.sent[0]!.message.subject).toBe('Your sign-in code');

    const b = setup();
    await requestCode(b.deps, { ip: null, address: await mkFr(), locale: 'toString' as 'de' });
    await settlePendingMail();
    expect(b.sent[0]!.message.subject).toBe('Dein Anmeldecode');

    const known = addr();
    await createPerson(db, { email: known });
    const c = setup();
    await requestCode(c.deps, { ip: null, address: known, locale: 'toString' as 'de' });
    await settlePendingMail();
    expect(c.sent[0]!.message.subject).toBe('Dein Anmeldecode');
  });
});

describe('requestCode: neutral failures', () => {
  it('a throwing mailer answers accepted and logs a fixed text without the address', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const logs = captureConsole();
    const { deps } = setup({ mailer: { send: () => Promise.reject(new TypeError(`smtp refused ${address}`)) } });
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(logs.text()).toContain('login code mail failed');
    expect(logs.text()).not.toContain(address);
    expect(logs.text()).not.toContain('smtp refused');
  });

  it('a closed database connection on the known path answers accepted, like an unknown address', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const closed = createTestDb(1);
    await closed.$client.end();
    const logs = captureConsole();
    const { deps } = setup({ db: closed });
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    expect(await requestCode(deps, { ip: null, address: addr() })).toEqual({ accepted: true });
    expect(logs.text()).toContain('login code request failed:');
    expect(logs.text()).not.toContain(address);
  });

  it('validation and rate-limit errors still propagate', async () => {
    const { deps } = setup();
    await expect(requestCode(deps, { ip: null, address: 'nope' })).rejects.toBeInstanceOf(ValidationError);
    const address = addr();
    await requestCode(deps, { ip: null, address });
    await expect(requestCode(deps, { ip: null, address })).rejects.toBeInstanceOf(TooManyRequestsError);
  });
});

describe('requestCode: mail is not awaited', () => {
  it('resolves while the mailer never answers; the mail call was made and settles later', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const calls: MailMessage[] = [];
    let release!: () => void;
    const { deps } = setup({ mailer: { send: (m) => {
      calls.push(m);
      return new Promise((resolve) => {
        release = () => resolve({ status: MAIL_STATUS.SENT });
      });
    } } });
    expect(await requestCode(deps, { ip: null, address })).toEqual({ accepted: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.to).toBe(address);
    // the never-answering send stays in the module-wide pending set: finish it so later tests can settle
    release();
    await settlePendingMail();
  });

  it('settlePendingMail waits for a slow send and then the mail is in the capture', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const sent: MailMessage[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps } = setup({ mailer: { send: async (m) => {
      await gate;
      sent.push(m);
      return { status: MAIL_STATUS.SENT };
    } } });
    await requestCode(deps, { ip: null, address });
    expect(sent).toHaveLength(0);
    const settled = settlePendingMail();
    release();
    await settled;
    expect(sent).toHaveLength(1);
  });

  it('a throwing mailer rejects neither requestCode nor settlePendingMail and logs no address', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const logs = captureConsole();
    const { deps } = setup({ mailer: { send: () => {
      throw new Error(`boom ${address}`);
    } } });
    await expect(requestCode(deps, { ip: null, address })).resolves.toEqual({ accepted: true });
    await expect(settlePendingMail()).resolves.toBeUndefined();
    expect(logs.text()).not.toContain(address);
    expect(logs.text()).not.toContain('boom');
  });
});

describe('requestCode: response time floor', () => {
  const floor = IDENTITY_LIMITS.minResponseMs;

  /** Clock that advances by `workMs` on every read after the first, imitating work done by the request. */
  function slowClock(workMs: number) {
    let t = T0.getTime();
    let first = true;
    return () => {
      if (first) {
        first = false;
        return new Date(t);
      }
      t += workMs;
      return new Date(t);
    };
  }

  it('known and unknown addresses both sleep up to the floor', async () => {
    const known = addr();
    await createPerson(db, { email: known });
    const sleeps: number[] = [];
    for (const address of [known, addr()]) {
      const { deps } = setup({ sleep: async ms => void sleeps.push(ms) });
      await requestCode(deps, { ip: null, address });
    }
    expect(sleeps).toEqual([floor, floor]);
  });

  it('sleeps only the rest of the floor, and not at all when the work took longer', async () => {
    const sleeps: number[] = [];
    const sleep = async (ms: number) => void sleeps.push(ms);
    // unknown path reads the clock once more at the end: elapsed = workMs
    await requestCode(setup({ clock: slowClock(100), sleep }).deps, { ip: null, address: addr() });
    expect(sleeps).toEqual([floor - 100]);
    await requestCode(setup({ clock: slowClock(floor), sleep }).deps, { ip: null, address: addr() });
    await requestCode(setup({ clock: slowClock(floor + 500), sleep }).deps, { ip: null, address: addr() });
    expect(sleeps).toEqual([floor - 100]);
  });

  it('pads the early exits and the neutral error path as well', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const sleeps: number[] = [];
    const { deps, advance } = setup({ sleep: async ms => void sleeps.push(ms) });
    await requestCode(deps, { ip: null, address });
    advance(IDENTITY_LIMITS.minPauseMs);
    await requestCode(deps, { ip: null, address }); // fresh code exit
    const closed = createTestDb(1);
    await closed.$client.end();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await requestCode(setup({ db: closed, sleep: async ms => void sleeps.push(ms) }).deps, { ip: null, address });
    expect(sleeps).toEqual([floor, floor, floor]);
  });

  it('refusals and validation errors are not padded', async () => {
    const sleeps: number[] = [];
    const { deps } = setup({ sleep: async ms => void sleeps.push(ms) });
    const address = addr();
    await requestCode(deps, { ip: null, address });
    await expect(requestCode(deps, { ip: null, address })).rejects.toBeInstanceOf(TooManyRequestsError);
    await expect(requestCode(deps, { ip: null, address: 'nope' })).rejects.toBeInstanceOf(ValidationError);
    expect(sleeps).toHaveLength(1);
  });
});

describe('requestCode: abuse signals', () => {
  const refused = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof TooManyRequestsError ? 'refused' : 'other'));

  it('a normal request records nothing', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const signals = createRecordingSignals();
    await requestCode(setup({ signals }).deps, { ip: '203.0.113.7', address });
    await settlePendingMail();
    expect(signals.calls).toEqual([]);
  });

  it('records REQUEST_LIMITED once per refusal (pause, hourly, IP) with the source key', async () => {
    const signals = createRecordingSignals();
    const address = addr();
    const { deps, advance } = setup({ signals, limits: { ...IDENTITY_LIMITS, minPauseMs: 1000, requestsPerAddressPerHour: 2, requestsPerIpPerHour: 4 } });
    await requestCode(deps, { ip: '203.0.113.7', address });
    expect(await refused(requestCode(deps, { ip: '203.0.113.7', address }))).toBe('refused'); // pause
    advance(1000);
    await requestCode(deps, { ip: '203.0.113.7', address });
    advance(1000);
    expect(await refused(requestCode(deps, { ip: '203.0.113.7', address }))).toBe('refused'); // hourly
    await requestCode(deps, { ip: '2001:db8:1:2:3:4:5:6', address: addr() });
    expect(await refused(requestCode(deps, { ip: '203.0.113.7', address: addr() }))).toBe('refused'); // IP
    expect(signals.calls).toEqual([
      { signal: ABUSE_SIGNAL.REQUEST_LIMITED, source: '203.0.113.7' },
      { signal: ABUSE_SIGNAL.REQUEST_LIMITED, source: '203.0.113.7' },
      { signal: ABUSE_SIGNAL.REQUEST_LIMITED, source: '203.0.113.7' },
    ]);
  });

  it('passes the ipLimiterKey of the IP, and null when the IP is null', async () => {
    const signals = createRecordingSignals();
    const address = addr();
    const { deps } = setup({ signals, limits: { ...IDENTITY_LIMITS, minPauseMs: 1000_000 } });
    await requestCode(deps, { ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd', address });
    await refused(requestCode(deps, { ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd', address }));
    await refused(requestCode(deps, { ip: null, address }));
    expect(signals.calls.map(c => c.source)).toEqual([ipLimiterKey('2001:db8:1:2::'), null]);
    expect(signals.calls[0]!.source).toBe('2001:db8:1:2::/64');
  });

  it('records MAIL_CAP_REACHED for the fourth code within an hour', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const signals = createRecordingSignals();
    const { deps, advance } = setup({ signals });
    for (let i = 0; i < 3; i++) {
      await requestCode(deps, { ip: '203.0.113.7', address });
      advance(IDENTITY_LIMITS.freshCodeWindowMs);
    }
    expect(signals.calls).toEqual([]);
    await requestCode(deps, { ip: '203.0.113.7', address });
    await settlePendingMail();
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.MAIL_CAP_REACHED, source: '203.0.113.7' }]);
  });

  it('records REQUEST_ERROR for a closed database connection and answers accepted', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const closed = createTestDb(1);
    await closed.$client.end();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const signals = createRecordingSignals();
    expect(await requestCode(setup({ signals, db: closed }).deps, { ip: null, address })).toEqual({ accepted: true });
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.REQUEST_ERROR, source: null }]);
  });

  it.each([
    ['throwing', { send: () => Promise.reject(new Error('smtp')) } satisfies Mailer],
    ['failing', { send: () => Promise.resolve({ status: MAIL_STATUS.FAILED }) } satisfies Mailer],
  ])('records REQUEST_ERROR for a %s mailer and answers accepted', async (_name, mailer) => {
    const address = addr();
    await createPerson(db, { email: address });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const signals = createRecordingSignals();
    expect(await requestCode(setup({ signals, mailer }).deps, { ip: '203.0.113.7', address })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.REQUEST_ERROR, source: '203.0.113.7' }]);
  });
});

describe('requestCode: global login mail cap', () => {
  /** A fake of the router log: counts the mails the fake mailer has taken after `since`. */
  function capped(perHour: number) {
    const ctx = setup();
    ctx.deps.loginMails = {
      perHour,
      countSince: async since => ctx.sent.filter(s => s.at > since && s.priority === MAIL_PRIORITY.IMMEDIATE).length,
    };
    return ctx;
  }
  const mailsFor = (sent: { message: MailMessage }[], address: string) => sent.filter(s => s.message.to === address);

  it('sends login codes as immediate mails from the codes sender', async () => {
    const address = addr();
    await createPerson(db, { email: address });
    const { deps, sent } = capped(10);
    await requestCode(deps, { ip: null, address });
    await settlePendingMail();
    expect(sent.map(s => [s.priority, s.sender])).toEqual([[MAIL_PRIORITY.IMMEDIATE, MAIL_SENDER.CODES]]);
  });

  it('applies no global cap when none is configured', async () => {
    const addresses = Array.from({ length: 6 }, () => addr());
    for (const address of addresses) {
      await createPerson(db, { email: address });
    }
    const ctx = setup();
    ctx.deps.loginMails = { countSince: async () => 1_000_000 };
    for (const address of addresses) {
      await requestCode(ctx.deps, { ip: null, address });
      await settlePendingMail();
    }
    expect(ctx.sent).toHaveLength(6);
  });

  it('gives the neutral answer and no mail at the cap, and frees up after the hour', async () => {
    const [a, b, c] = [addr(), addr(), addr()];
    for (const address of [a, b, c]) {
      await createPerson(db, { email: address });
    }
    const { deps, sent, advance } = capped(2);
    for (const address of [a, b]) {
      await requestCode(deps, { ip: null, address });
      await settlePendingMail();
    }
    expect(sent).toHaveLength(2);
    expect(await requestCode(deps, { ip: null, address: c })).toEqual({ accepted: true });
    await settlePendingMail();
    expect(sent).toHaveLength(2);
    expect(await rows(c)).toHaveLength(0);
    expect((deps.signals as ReturnType<typeof createRecordingSignals>).signals()).toContain(ABUSE_SIGNAL.MAIL_CAP_REACHED);
    advance(HOUR + MIN);
    await requestCode(deps, { ip: null, address: c });
    await settlePendingMail();
    expect(mailsFor(sent, c)).toHaveLength(1);
  });

  it('bombing three addresses cannot exceed the cap and a fourth address still gets a code under it', async () => {
    const bombed = [addr(), addr(), addr()];
    const fourth = addr();
    for (const address of [...bombed, fourth]) {
      await createPerson(db, { email: address });
    }
    // Each address may take 3 mails per hour: 9 mails at most from the bombed ones, cap 10.
    const { deps, sent, advance } = capped(10);
    for (let round = 0; round < 5; round++) {
      for (const address of bombed) {
        await requestCode(deps, { ip: null, address });
        await settlePendingMail();
      }
      advance(3 * MIN);
    }
    expect(sent).toHaveLength(9);
    // 9 of 10 used: the fourth address still gets its code, then the cap holds for everybody else.
    await requestCode(deps, { ip: null, address: fourth });
    await settlePendingMail();
    expect(mailsFor(sent, fourth)).toHaveLength(1);
    expect(sent).toHaveLength(10);
    await requestCode(deps, { ip: null, address: addr() });
    advance(HOUR);
  });

  it('never takes more than the cap when bombing exceeds it', async () => {
    const bombed = [addr(), addr(), addr()];
    for (const address of bombed) {
      await createPerson(db, { email: address });
    }
    const { deps, sent } = capped(5);
    for (let round = 0; round < 3; round++) {
      for (const address of bombed) {
        await requestCode(deps, { ip: null, address });
        await settlePendingMail();
        deps.limiter.resetPrefix('pause:');
      }
      deps.limiter.resetPrefix('pause:');
    }
    expect(sent.length).toBeLessThanOrEqual(5);
  });
});
