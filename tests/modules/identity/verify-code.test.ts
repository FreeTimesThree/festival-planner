import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { loginCode, ownerAllowlist, person, platformAdmin, session } from '../../../server/database/schema';
import { MAIL_STATUS, type MailMessage, type Mailer } from '#modules/messaging';
import { ABUSE_SIGNAL, getSession, requestCode, settlePendingMail, signOut, verifyCode, VERIFY_FAILURE, type IdentityDeps } from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createRateLimiter, hashCode, hashToken, normalizeCode } from '#modules/identity/entities';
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
const DAY = 24 * HOUR;
const addr = () => `${randomUUID()}@example.test`;

function setup(over: Partial<IdentityDeps> = {}) {
  let now = T0;
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return { status: MAIL_STATUS.SENT };
    },
  };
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
    random: n => new Uint8Array(randomBytes(n)),
    sleep: async () => {},
    ...over,
  };
  return {
    deps,
    sent,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    /** Runs requestCode and returns the canonical code from the captured mail. */
    async request(address: string) {
      await requestCode(deps, { ip: null, address });
      await settlePendingMail();
      return normalizeCode(/[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(sent.at(-1)!.text)![0])!;
    },
  };
}

/** Inserts an open code with a known value (canonical form). */
async function seedCode(address: string, code: string, createdAt = T0) {
  const [row] = await db.insert(loginCode).values({
    address,
    codeHash: hashCode(SECRET, address, code),
    createdAt,
    expiresAt: new Date(createdAt.getTime() + IDENTITY_LIMITS.codeTtlMs),
  }).returning();
  return row!;
}

const codeRow = async (id: string) => (await db.select().from(loginCode).where(eq(loginCode.id, id)))[0]!;
const codesOf = (address: string) => db.select().from(loginCode).where(eq(loginCode.address, address));
const peopleWith = (email: string) => db.select().from(person).where(eq(person.email, email));
const sessionsOf = (personId: string) => db.select().from(session).where(eq(session.personId, personId));

/** A db stand-in that counts every property access (any query starts with one). */
function countingDb() {
  let touched = 0;
  const proxy = new Proxy({}, {
    get() {
      touched++;
      throw new Error('database touched');
    },
  }) as IdentityDeps['db'];
  return { proxy, touched: () => touched };
}

const wrong = (code: string) => (code[0] === 'Z' ? 'Y' : 'Z') + code.slice(1);

describe('verifyCode: success', () => {
  it.each(['allowlist', 'admin'])('%s without person: creates the person and a session', async (kind) => {
    const address = addr();
    if (kind === 'allowlist') {
      await db.insert(ownerAllowlist).values({ email: address });
    }
    else {
      await db.insert(platformAdmin).values({ email: address });
    }
    const { deps, request } = setup();
    const code = await request(address);

    const result = await verifyCode(deps, { ip: null, address, code });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const people = await peopleWith(address);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ id: result.personId, name: null });
    const sessions = await sessionsOf(result.personId);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: result.sessionId, tokenHash: hashToken(result.token) });
    expect(sessions[0]!.createdAt.getTime()).toBe(T0.getTime());
    expect(sessions[0]!.lastActiveAt.getTime()).toBe(T0.getTime());
    expect((await codesOf(address))[0]!.consumedAt?.getTime()).toBe(T0.getTime());
  });

  it('existing person: no second person, a new token each login', async () => {
    const p = await createPerson(db);
    const { deps, request, advance } = setup();
    const first = await verifyCode(deps, { ip: null, address: p.email, code: await request(p.email) });
    advance(2 * MIN);
    const second = await verifyCode(deps, { ip: null, address: p.email, code: await request(p.email) });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) {
      return;
    }
    expect(first.personId).toBe(p.id);
    expect(second.personId).toBe(p.id);
    expect(first.token).not.toBe(second.token);
    expect(await peopleWith(p.email)).toHaveLength(1);
    expect(await sessionsOf(p.id)).toHaveLength(2);
  });

  it('stores the token only as SHA-256 hash', async () => {
    const p = await createPerson(db);
    const { deps, request } = setup();
    const result = await verifyCode(deps, { ip: null, address: p.email, code: await request(p.email) });
    if (!result.ok) {
      throw new Error('expected success');
    }
    const [row] = await sessionsOf(p.id);
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.tokenHash).toBe(hashToken(result.token));
    // the raw token appears in no column of any session or login_code row
    const hits = await db.execute<{ n: number }>(sql`select (
        (select count(*) from session s where s::text like ${'%' + result.token + '%'})
        + (select count(*) from login_code c where c::text like ${'%' + result.token + '%'})
      )::int as n`);
    expect(hits.rows[0]!.n).toBe(0);
  });

  it('accepts input variants: lower case, hyphen, space, O for 0, upper-case address', async () => {
    const variants = ['0a0b1c2d', '0A0B-1C2D', '0A0B 1C2D', 'OA0B-1C2D', ' oaob lc2d ', '0A0B1C2D'];
    for (const variant of variants) {
      const p = await createPerson(db);
      await seedCode(p.email, '0A0B1C2D');
      const { deps } = setup();
      const result = await verifyCode(deps, { ip: null, address: `  ${p.email.toUpperCase()} `, code: variant });
      expect(result.ok, variant).toBe(true);
    }
  });
});

describe('verifyCode: failures', () => {
  it('single use: the second submission of the correct code gives NO_OPEN_CODE', async () => {
    const p = await createPerson(db);
    const { deps, request } = setup();
    const code = await request(p.email);
    expect((await verifyCode(deps, { ip: null, address: p.email, code })).ok).toBe(true);
    expect(await verifyCode(deps, { ip: null, address: p.email, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
    expect(await sessionsOf(p.id)).toHaveLength(1);
  });

  it('five wrong guesses make the sixth, correct one LOCKED', async () => {
    const p = await createPerson(db);
    const { deps, request } = setup();
    const code = await request(p.email);
    for (let i = 0; i < 5; i++) {
      expect(await verifyCode(deps, { ip: null, address: p.email, code: wrong(code) })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    }
    expect(await verifyCode(deps, { ip: null, address: p.email, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.LOCKED });
    const [row] = await codesOf(p.email);
    expect(row!.attempts).toBe(5);
    expect(row!.consumedAt).toBeNull();
    expect(await sessionsOf(p.id)).toHaveLength(0);
  });

  it('a wrong guess is not rolled back: attempts = 1', async () => {
    const p = await createPerson(db);
    const row = await seedCode(p.email, 'ABCD1234');
    const { deps } = setup();
    expect(await verifyCode(deps, { ip: null, address: p.email, code: 'ABCD1235' })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    expect((await codeRow(row.id)).attempts).toBe(1);
  });

  it('A\'s code entered with address B fails and leaves A\'s attempts alone', async () => {
    const a = await createPerson(db);
    const b = await createPerson(db);
    const rowA = await seedCode(a.email, 'AAAA1111');
    const { deps } = setup();
    // B has no code at all
    expect(await verifyCode(deps, { ip: null, address: b.email, code: 'AAAA1111' })).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
    // B has its own code: A's code is a wrong guess against B's row
    const rowB = await seedCode(b.email, 'BBBB2222');
    expect(await verifyCode(deps, { ip: null, address: b.email, code: 'AAAA1111' })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    expect((await codeRow(rowB.id)).attempts).toBe(1);
    expect((await codeRow(rowA.id)).attempts).toBe(0);
    expect((await verifyCode(deps, { ip: null, address: a.email, code: 'AAAA1111' })).ok).toBe(true);
  });

  it('an older code fails after a newer request; the newer one still works', async () => {
    const p = await createPerson(db);
    const { deps, request, advance } = setup();
    const older = await request(p.email);
    advance(2 * MIN);
    const newer = await request(p.email);
    expect(older).not.toBe(newer);
    const rows = await codesOf(p.email);
    const newestRow = rows.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
    const olderRow = rows.find(r => r.id !== newestRow.id)!;
    expect(await verifyCode(deps, { ip: null, address: p.email, code: older })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    // The failed attempt is counted on the NEWEST code; the older code is untouched.
    expect((await codeRow(newestRow.id)).attempts).toBe(1);
    expect((await codeRow(olderRow.id)).attempts).toBe(0);
    expect((await verifyCode(deps, { ip: null, address: p.email, code: newer })).ok).toBe(true);
  });

  it('only the newest open code is considered, even if an older one is still open', async () => {
    const p = await createPerson(db);
    const older = await seedCode(p.email, 'AAAA0000', new Date(T0.getTime() - MIN));
    await seedCode(p.email, 'BBBB0000');
    const { deps } = setup();
    expect(await verifyCode(deps, { ip: null, address: p.email, code: 'AAAA0000' })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    expect((await codeRow(older.id)).attempts).toBe(0);
  });

  it('an expired code fails with EXPIRED (clock advanced to the TTL)', async () => {
    const p = await createPerson(db);
    const { deps, request, advance } = setup();
    const code = await request(p.email);
    advance(IDENTITY_LIMITS.codeTtlMs);
    expect(await verifyCode(deps, { ip: null, address: p.email, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.EXPIRED });
  });

  it('malformed input fails without touching the database', async () => {
    const counting = countingDb();
    const { deps } = setup({ db: counting.proxy });
    const inputs = [
      { address: 'nope', code: 'ABCD1234' },
      { address: '', code: 'ABCD1234' },
      { address: addr(), code: 'ABC' },
      { address: addr(), code: 'ABCD12345' },
      { address: addr(), code: 'ABCD123U' },
      { address: addr(), code: '' },
    ];
    for (const input of inputs) {
      expect(await verifyCode(deps, { ...input, ip: null })).toEqual({ ok: false, reason: VERIFY_FAILURE.MALFORMED });
    }
    expect(counting.touched()).toBe(0);
  });

  it('removed from the allowlist between request and verify: NOT_ELIGIBLE, no session, code consumed', async () => {
    const address = addr();
    await db.insert(ownerAllowlist).values({ email: address });
    const { deps, request } = setup();
    const code = await request(address);
    await db.delete(ownerAllowlist).where(eq(ownerAllowlist.email, address));
    expect(await verifyCode(deps, { ip: null, address, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.NOT_ELIGIBLE });
    expect(await peopleWith(address)).toHaveLength(0);
    const [row] = await codesOf(address);
    expect(row!.consumedAt).not.toBeNull();
    expect(await verifyCode(deps, { ip: null, address, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
  });
});

describe('verifyCode: failures per IP', () => {
  it('100 failures from one IP in an hour block the 101st attempt, even with the right code', async () => {
    const p = await createPerson(db);
    const { deps, request, advance } = setup();
    const code = await request(p.email);
    for (let i = 0; i < IDENTITY_LIMITS.verifyFailuresPerIpPerHour; i++) {
      const r = await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: '5.6.7.8' });
      expect(r).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
    }
    expect(await verifyCode(deps, { address: p.email, code, ip: '5.6.7.8' })).toEqual({ ok: false, reason: VERIFY_FAILURE.RATE_LIMITED });
    // other IP and no IP are unaffected, and the blocked attempt did not touch the code
    expect((await codesOf(p.email))[0]!.attempts).toBe(0);
    expect((await verifyCode(deps, { address: p.email, code, ip: '5.6.7.9' })).ok).toBe(true);
    // the block ends after the hour
    advance(HOUR);
    expect((await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: '5.6.7.8' })).ok).toBe(false);
    expect(await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: '5.6.7.8' })).not.toEqual({ ok: false, reason: VERIFY_FAILURE.RATE_LIMITED });
  });

  it('a successful verification records no failure; a null IP is never limited', async () => {
    const { deps, request } = setup({ limits: { ...IDENTITY_LIMITS, verifyFailuresPerIpPerHour: 1 } });
    for (let i = 0; i < 3; i++) {
      const p = await createPerson(db);
      const code = await request(p.email);
      expect((await verifyCode(deps, { address: p.email, code, ip: '7.7.7.7' })).ok).toBe(true);
    }
    for (let i = 0; i < 3; i++) {
      expect(await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: null })).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
    }
  });

  it('uses the decided shared-network budget', () => {
    expect(IDENTITY_LIMITS.verifyFailuresPerIpPerHour).toBe(100);
  });

  it('100 EXPIRED results do not block the 101st attempt; a correct code still verifies', async () => {
    const p = await createPerson(db);
    const stale = await createPerson(db);
    await seedCode(stale.email, 'ABCD1234');
    const { deps, request, advance } = setup();
    advance(IDENTITY_LIMITS.codeTtlMs);
    const code = await request(p.email);
    for (let i = 0; i < IDENTITY_LIMITS.verifyFailuresPerIpPerHour; i++) {
      expect(await verifyCode(deps, { address: stale.email, code: 'ABCD1234', ip: '4.4.4.4' })).toEqual({ ok: false, reason: VERIFY_FAILURE.EXPIRED });
    }
    expect((await verifyCode(deps, { address: p.email, code, ip: '4.4.4.4' })).ok).toBe(true);
  });

  it('100 WRONG_CODE results block the 101st with RATE_LIMITED', async () => {
    const p = await createPerson(db);
    const { deps, request } = setup();
    const code = await request(p.email);
    // wrong guesses on distinct addresses, so the code itself never locks
    for (let i = 0; i < IDENTITY_LIMITS.verifyFailuresPerIpPerHour; i++) {
      const other = await createPerson(db);
      await seedCode(other.email, 'ABCD1234');
      expect(await verifyCode(deps, { address: other.email, code: 'ZZZZ9999', ip: '4.4.4.5' })).toEqual({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
    }
    expect(await verifyCode(deps, { address: p.email, code, ip: '4.4.4.5' })).toEqual({ ok: false, reason: VERIFY_FAILURE.RATE_LIMITED });
  });

  it('NO_OPEN_CODE counts against the IP budget', async () => {
    const { deps } = setup({ limits: { ...IDENTITY_LIMITS, verifyFailuresPerIpPerHour: 2 } });
    for (let i = 0; i < 2; i++) {
      await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: '3.3.3.1' });
    }
    expect(await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip: '3.3.3.1' })).toEqual({ ok: false, reason: VERIFY_FAILURE.RATE_LIMITED });
  });

  it('LOCKED, MALFORMED and NOT_ELIGIBLE do not count', async () => {
    const { deps } = setup({ limits: { ...IDENTITY_LIMITS, verifyFailuresPerIpPerHour: 2 } });
    const ip = '3.3.3.2';
    const locked = await createPerson(db);
    const row = await seedCode(locked.email, 'ABCD1234');
    await db.update(loginCode).set({ attempts: IDENTITY_LIMITS.maxAttempts }).where(eq(loginCode.id, row.id));
    const unknown = [addr(), addr(), addr()];
    for (const a of unknown) {
      await seedCode(a, 'ABCD1234');
    }
    for (let i = 0; i < 3; i++) {
      expect(await verifyCode(deps, { address: locked.email, code: 'ABCD1234', ip })).toEqual({ ok: false, reason: VERIFY_FAILURE.LOCKED });
      expect(await verifyCode(deps, { address: 'nope', code: 'x', ip })).toEqual({ ok: false, reason: VERIFY_FAILURE.MALFORMED });
      expect(await verifyCode(deps, { address: unknown[i]!, code: 'ABCD1234', ip })).toEqual({ ok: false, reason: VERIFY_FAILURE.NOT_ELIGIBLE });
    }
    // still not blocked: a missing code is judged by the code, not by the budget
    expect(await verifyCode(deps, { address: addr(), code: 'ABCD1234', ip })).toEqual({ ok: false, reason: VERIFY_FAILURE.NO_OPEN_CODE });
  });

  it('reads the clock after the row lock wait', async () => {
    const p = await createPerson(db);
    const row = await seedCode(p.email, 'ABCD1234');
    let now = T0;
    const blocker = await db.$client.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM login_code WHERE id = $1 FOR UPDATE', [row.id]);
      const { deps } = setup({ clock: () => now });
      const pending = verifyCode(deps, { address: p.email, code: 'ABCD1234', ip: null });
      await new Promise(resolve => setTimeout(resolve, 200));
      // the code expires while the verification waits for the lock
      now = new Date(T0.getTime() + IDENTITY_LIMITS.codeTtlMs);
      await blocker.query('COMMIT');
      expect(await pending).toEqual({ ok: false, reason: VERIFY_FAILURE.EXPIRED });
    }
    finally {
      blocker.release();
    }
  });
});

describe('getSession and signOut', () => {
  async function login() {
    const p = await createPerson(db, { name: 'Anna' });
    const ctx = setup();
    const result = await verifyCode(ctx.deps, { ip: null, address: p.email, code: await ctx.request(p.email) });
    if (!result.ok) {
      throw new Error('login failed');
    }
    const lastActive = async () => (await sessionsOf(p.id))[0]?.lastActiveAt.getTime();
    return { ...ctx, p, token: result.token, sessionId: result.sessionId, lastActive };
  }

  it('a valid token returns the session and the person', async () => {
    const { deps, p, token, sessionId } = await login();
    expect(await getSession(deps, token)).toEqual({ sessionId, person: { id: p.id, email: p.email, name: 'Anna' } });
  });

  it('writes last_active_at only after an hour', async () => {
    const { deps, token, advance, lastActive } = await login();
    const spy = vi.spyOn(db, 'update');
    advance(HOUR - 1);
    expect(await getSession(deps, token)).not.toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(await lastActive()).toBe(T0.getTime());
    advance(1);
    expect(await getSession(deps, token)).not.toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await lastActive()).toBe(T0.getTime() + HOUR);
  });

  it('sliding: active sessions survive past 30 days; 30 idle days give null', async () => {
    const { deps, token, advance, p } = await login();
    for (let i = 0; i < 4; i++) {
      advance(10 * DAY);
      expect(await getSession(deps, token)).not.toBeNull();
    }
    advance(30 * DAY);
    expect(await getSession(deps, token)).toBeNull();
    expect(await sessionsOf(p.id)).toHaveLength(0);
  });

  it('reports the cookie lifetime only when it touched, shortened by the 90-day cap', async () => {
    const { deps, token, advance } = await login();
    advance(HOUR - 1);
    expect((await getSession(deps, token))!.cookieMaxAgeSeconds).toBeUndefined();
    advance(1);
    expect((await getSession(deps, token))!.cookieMaxAgeSeconds).toBe(30 * 86_400);
    for (let i = 0; i < 8; i++) {
      advance(10 * DAY);
      await getSession(deps, token);
    }
    advance(5 * DAY - HOUR); // 80 days + 1 hour so far, so now = login + 85 days
    const s = await getSession(deps, token);
    expect(s!.cookieMaxAgeSeconds).toBe(5 * 86_400);
  });

  it('a session older than 90 days is dead even if used a minute ago, and is deleted', async () => {
    const { deps, token, advance, p } = await login();
    for (let i = 0; i < 8; i++) {
      advance(10 * DAY);
      expect(await getSession(deps, token)).not.toBeNull();
    }
    advance(10 * DAY - 60_000);
    expect(await getSession(deps, token)).not.toBeNull();
    advance(60_000);
    expect(await getSession(deps, token)).toBeNull();
    expect(await sessionsOf(p.id)).toHaveLength(0);
  });

  it('unknown or malformed tokens give null; malformed ones without a query', async () => {
    const { deps } = setup();
    expect(await getSession(deps, Buffer.from(randomBytes(32)).toString('base64url'))).toBeNull();
    const counting = countingDb();
    const offline = { ...deps, db: counting.proxy };
    for (const token of ['', 'abc', `${'a'.repeat(42)}!`, 'a'.repeat(44), undefined as unknown as string]) {
      expect(await getSession(offline, token)).toBeNull();
    }
    expect(counting.touched()).toBe(0);
  });

  it('signOut invalidates the token and is idempotent', async () => {
    const { deps, token, p } = await login();
    await signOut(deps, token);
    expect(await getSession(deps, token)).toBeNull();
    expect(await sessionsOf(p.id)).toHaveLength(0);
    await expect(signOut(deps, token)).resolves.toBeUndefined();
    await expect(signOut(deps, '')).resolves.toBeUndefined();
  });
});

describe('no leaks', () => {
  it('writes neither raw code nor token to any log output', async () => {
    const out: string[] = [];
    const capture = (c: unknown) => {
      out.push(String(c));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void out.push(args.map(String).join(' ')));
    }
    const p = await createPerson(db);
    const { deps, request } = setup();
    const code = await request(p.email);
    await verifyCode(deps, { ip: null, address: p.email, code: wrong(code) });
    const result = await verifyCode(deps, { ip: null, address: p.email, code });
    if (!result.ok) {
      throw new Error('login failed');
    }
    await getSession(deps, result.token);
    await signOut(deps, result.token);
    vi.restoreAllMocks();
    const text = out.join('\n');
    expect(text).not.toContain(code);
    expect(text).not.toContain(wrong(code));
    expect(text).not.toContain(result.token);
  });
});

describe('verifyCode: abuse signals', () => {
  it('a normal login records nothing', async () => {
    const p = await createPerson(db);
    const signals = createRecordingSignals();
    const { deps, request } = setup({ signals });
    const code = await request(p.email);
    expect((await verifyCode(deps, { ip: '203.0.113.7', address: p.email, code })).ok).toBe(true);
    expect(signals.calls).toEqual([]);
  });

  it('five wrong guesses record CODE_LOCKED exactly once, the sixth guess does not', async () => {
    const p = await createPerson(db);
    const signals = createRecordingSignals();
    const { deps, request } = setup({ signals });
    const code = await request(p.email);
    for (let i = 0; i < 4; i++) {
      await verifyCode(deps, { ip: '203.0.113.7', address: p.email, code: wrong(code) });
    }
    expect(signals.calls).toEqual([]);
    await verifyCode(deps, { ip: '203.0.113.7', address: p.email, code: wrong(code) });
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.CODE_LOCKED, source: '203.0.113.7' }]);
    expect(await verifyCode(deps, { ip: '203.0.113.7', address: p.email, code: wrong(code) })).toEqual({ ok: false, reason: VERIFY_FAILURE.LOCKED });
    expect(signals.signals()).toEqual([ABUSE_SIGNAL.CODE_LOCKED]);
  });

  it('passes null as source when the IP is null', async () => {
    const p = await createPerson(db);
    const signals = createRecordingSignals();
    const { deps, request } = setup({ signals });
    const code = await request(p.email);
    for (let i = 0; i < 5; i++) {
      await verifyCode(deps, { ip: null, address: p.email, code: wrong(code) });
    }
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.CODE_LOCKED, source: null }]);
  });

  it('records VERIFY_IP_LIMITED for the attempt after the failure budget is used up', async () => {
    const signals = createRecordingSignals();
    const { deps } = setup({ signals, limits: { ...IDENTITY_LIMITS, verifyFailuresPerIpPerHour: 5 } });
    for (let i = 0; i < 5; i++) {
      await verifyCode(deps, { ip: '2001:db8:1:2:aaaa::1', address: addr(), code: 'ABCD2345' });
    }
    expect(signals.calls).toEqual([]);
    expect(await verifyCode(deps, { ip: '2001:db8:1:2:bbbb::2', address: addr(), code: 'ABCD2345' })).toEqual({ ok: false, reason: VERIFY_FAILURE.RATE_LIMITED });
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.VERIFY_IP_LIMITED, source: '2001:db8:1:2::/64' }]);
  });

  it('records CODE_EXPIRED once for an expired code', async () => {
    const p = await createPerson(db);
    const signals = createRecordingSignals();
    const { deps, request, advance } = setup({ signals });
    const code = await request(p.email);
    advance(IDENTITY_LIMITS.codeTtlMs + 1);
    expect(await verifyCode(deps, { ip: '203.0.113.7', address: p.email, code })).toEqual({ ok: false, reason: VERIFY_FAILURE.EXPIRED });
    expect(signals.calls).toEqual([{ signal: ABUSE_SIGNAL.CODE_EXPIRED, source: '203.0.113.7' }]);
  });
});
