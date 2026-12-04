// verifyCode with real connections: every call runs in its own transaction on its own pooled
// connection, all started at once. Each scenario repeats ROUNDS times, each round with a fresh
// person and code. Pool size: 15 per time-zone project (2 projects run in parallel).
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginCode, session } from '../../../server/database/schema';
import { verifyCode, VERIFY_FAILURE, type VerifyCodeDeps, type VerifyCodeResult } from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createRateLimiter, hashCode } from '#modules/identity/entities';
import { createTestDb } from '../../helpers/db';
import { createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';

const POOL_SIZE = 10;
const ROUNDS = 20;
const SECRET = 'test-secret';
const T0 = new Date('2026-06-01T12:00:00Z');
const CODE = 'K7M2Q9X4';
const WRONG = Array.from({ length: 20 }, (_, i) => `WR0NG${String(i).padStart(3, '0')}`);

let db: ReturnType<typeof createTestDb>;

beforeAll(async () => {
  db = createTestDb(POOL_SIZE);
  // Open all connections up front so that the rounds really run in parallel.
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(() => db.$client.end());

const deps = (): VerifyCodeDeps => ({
  db,
  clock: () => T0,
  secret: SECRET,
  limits: { ...IDENTITY_LIMITS },
  limiter: createRateLimiter(() => T0),
  signals: createRecordingSignals(),
  random: n => new Uint8Array(randomBytes(n)),
});

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: not finished within ${ms} ms (deadlock?)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A fresh person with one open code CODE. */
async function fresh() {
  const p = await createPerson(db);
  const [row] = await db.insert(loginCode).values({
    address: p.email,
    codeHash: hashCode(SECRET, p.email, CODE),
    createdAt: T0,
    expiresAt: new Date(T0.getTime() + IDENTITY_LIMITS.codeTtlMs),
  }).returning();
  const attempts = async () => (await db.select().from(loginCode).where(eq(loginCode.id, row!.id)))[0]!.attempts;
  const sessions = () => db.select().from(session).where(eq(session.personId, p.id));
  const verify = (code: string) => verifyCode(deps(), { ip: null, address: p.email, code });
  return { p, attempts, sessions, verify };
}

const reasons = (results: VerifyCodeResult[]) => results.map(r => (r.ok ? 'ok' : r.reason));
const count = (list: string[], value: string) => list.filter(x => x === value).length;

describe('verifyCode under concurrency', () => {
  it('(a) 20 parallel wrong guesses: attempts exactly 5, all fail, the correct code is LOCKED', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const label = `round ${round}`;
      const f = await fresh();
      const results = await withTimeout(Promise.all(WRONG.map(f.verify)), 5_000, label);
      const r = reasons(results);
      expect(count(r, VERIFY_FAILURE.WRONG_CODE), label).toBe(5);
      expect(count(r, VERIFY_FAILURE.LOCKED), label).toBe(15);
      expect(await f.attempts(), label).toBe(5);
      expect(await f.verify(CODE), label).toEqual({ ok: false, reason: VERIFY_FAILURE.LOCKED });
      expect(await f.sessions(), label).toHaveLength(0);
    }
  });

  it('(b) two parallel correct submissions: one success, one failure, one session', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const label = `round ${round}`;
      const f = await fresh();
      const results = await withTimeout(Promise.all([f.verify(CODE), f.verify(CODE)]), 5_000, label);
      const r = reasons(results);
      expect(count(r, 'ok'), label).toBe(1);
      expect(count(r, VERIFY_FAILURE.NO_OPEN_CODE), label).toBe(1);
      expect(await f.sessions(), label).toHaveLength(1);
    }
  });

  it('(c) parallel mix of wrong guesses and the correct code: at most one session, attempts at most 5', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const label = `round ${round}`;
      const f = await fresh();
      const inputs = [...WRONG.slice(0, 10), CODE, CODE];
      // vary the position of the correct submissions from round to round
      const shift = round % inputs.length;
      const ordered = [...inputs.slice(shift), ...inputs.slice(0, shift)];
      const results = await withTimeout(Promise.all(ordered.map(f.verify)), 5_000, label);
      const r = reasons(results);
      const sessions = await f.sessions();
      expect(count(r, 'ok'), label).toBeLessThanOrEqual(1);
      expect(sessions.length, label).toBe(count(r, 'ok'));
      expect(sessions.length, label).toBeLessThanOrEqual(1);
      const attempts = await f.attempts();
      expect(attempts, label).toBeLessThanOrEqual(5);
      expect(attempts, label).toBe(count(r, VERIFY_FAILURE.WRONG_CODE));
    }
  });
});
