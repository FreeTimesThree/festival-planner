// Mail router against real PostgreSQL with fake providers. Every test uses its own provider names,
// so rows of other tests in the shared `mail_send` table never count against its budgets.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailSend } from '../../../server/database/schema';
import { MAIL_SEND_OUTCOME } from '#shared/domain/mail-send-outcome';
import {
  MAIL_FAILURE_REASON, MAIL_PRIORITY, MAIL_SENDER, MAIL_STATUS,
  createMailRouter, purgeMailSend,
  type MailBudget, type Mailer, type MailRouter, type MailSendOptions, type RouterProvider,
} from '#modules/messaging';
import { createTestDb } from '../../helpers/db';

const T0 = new Date('2026-06-01T12:00:00Z');
const ADDRESS = 'secret.person@example.org';
const TEXT = 'very private mail text';
const msg = { to: ADDRESS, subject: 'Subject line', text: TEXT };
const IMM = { priority: MAIL_PRIORITY.IMMEDIATE };
const DEF = { priority: MAIL_PRIORITY.DEFERRABLE };

let db: ReturnType<typeof createTestDb>;
let now: Date;
let warn: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());
beforeEach(() => {
  now = T0;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  // Logs never carry the address or the text.
  for (const call of warn.mock.calls) {
    expect(call.join(' ')).not.toContain(ADDRESS);
    expect(call.join(' ')).not.toContain(TEXT);
  }
  vi.restoreAllMocks();
});

const at = (ms: number) => new Date(T0.getTime() + ms);
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const uniqueName = () => `p_${randomUUID().replace(/-/g, '')}`;

type FakeMode = 'ok' | 'fail' | 'throw';
type Fake = RouterProvider & { calls: number, mode: FakeMode, options: MailSendOptions[] };

/** A provider that counts its calls and can be told to fail (result) or throw. */
function fake(budget: MailBudget, mode: FakeMode = 'ok', name = uniqueName()): Fake {
  const f = {
    name,
    budget,
    from: { [MAIL_SENDER.CODES]: 'codes@example.net', [MAIL_SENDER.INVITATIONS]: 'invite@example.net' },
    calls: 0,
    mode,
    options: [] as MailSendOptions[],
  } as Fake;
  const mailer: Mailer = {
    async send(_message, options) {
      f.calls++;
      f.options.push(options);
      if (f.mode === 'throw') {
        throw new TypeError('boom');
      }
      return f.mode === 'ok' ? { status: MAIL_STATUS.SENT } : { status: MAIL_STATUS.FAILED, reason: 'transport_error' };
    },
  };
  f.mailer = mailer;
  return f;
}

function router(providers: RouterProvider[], codeReservePercent = 0, database = db): MailRouter {
  return createMailRouter({ db: database, providers, codeReservePercent, clock: () => now });
}

async function rowsOf(provider: string) {
  return db.select().from(mailSend).where(eq(mailSend.provider, provider));
}

async function sendTimes(r: MailRouter, n: number, options = IMM) {
  const results = [];
  for (let i = 0; i < n; i++) {
    results.push(await r.send(msg, options));
  }
  return results;
}

describe('provider choice and failover', () => {
  it('uses the first provider with budget and passes the sender of the mail kind', async () => {
    const a = fake({ perHour: 10 });
    const b = fake({ perHour: 10 });
    const r = router([a, b]);
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.SENT, provider: a.name });
    expect(await r.send(msg, { ...DEF, sender: MAIL_SENDER.INVITATIONS })).toMatchObject({ status: MAIL_STATUS.SENT });
    expect(a.calls).toBe(2);
    expect(b.calls).toBe(0);
    expect(a.options.map(o => o.from)).toEqual(['codes@example.net', 'invite@example.net']);
  });

  it('moves to the next provider when the first has no budget', async () => {
    const a = fake({ perHour: 1 });
    const b = fake({ perHour: 10 });
    const r = router([a, b]);
    await r.send(msg, IMM);
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.SENT, provider: b.name });
    expect([a.calls, b.calls]).toEqual([1, 1]);
  });

  it('hands over to the next provider when a send fails', async () => {
    const a = fake({ perHour: 10 }, 'fail');
    const b = fake({ perHour: 10 });
    expect(await router([a, b]).send(msg, IMM)).toEqual({ status: MAIL_STATUS.SENT, provider: b.name });
    expect((await rowsOf(a.name)).map(x => x.outcome)).toEqual([MAIL_SEND_OUTCOME.FAILED]);
    expect((await rowsOf(b.name)).map(x => x.outcome)).toEqual([MAIL_SEND_OUTCOME.SENT]);
  });

  it('treats a thrown error as failure and hands over', async () => {
    const a = fake({ perHour: 10 }, 'throw');
    const b = fake({ perHour: 10 });
    expect(await router([a, b]).send(msg, IMM)).toMatchObject({ status: MAIL_STATUS.SENT, provider: b.name });
    expect((await rowsOf(a.name)).map(x => x.outcome)).toEqual([MAIL_SEND_OUTCOME.FAILED]);
    expect(warn.mock.calls.join(' ')).toContain('TypeError');
  });

  it('returns FAILED when every provider fails, for both priorities', async () => {
    const a = fake({ perHour: 10 }, 'fail');
    const b = fake({ perHour: 10 }, 'throw');
    const r = router([a, b]);
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR });
    expect(await r.send(msg, DEF)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR });
    expect([a.calls, b.calls]).toEqual([2, 2]);
  });
});

describe('budget windows (fake clock)', () => {
  it('respects the per-second limit and frees it after the second', async () => {
    const a = fake({ perSecond: 2 });
    const r = router([a]);
    expect((await sendTimes(r, 3)).map(x => x.status)).toEqual([MAIL_STATUS.SENT, MAIL_STATUS.SENT, MAIL_STATUS.FAILED]);
    now = at(999);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.FAILED);
    now = at(SEC);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.SENT);
    expect(a.calls).toBe(3);
  });

  it('respects the per-hour limit as a sliding window', async () => {
    const a = fake({ perHour: 3 });
    const r = router([a]);
    for (const t of [0, 10 * MIN, 20 * MIN]) {
      now = at(t);
      expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.SENT);
    }
    now = at(59 * MIN);
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.NO_BUDGET });
    now = at(HOUR);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.SENT);
    now = at(HOUR + 1);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.FAILED);
  });

  it('respects the per-day limit', async () => {
    const a = fake({ perHour: 100, perDay: 3 });
    const r = router([a]);
    for (const t of [0, 2 * HOUR, 4 * HOUR]) {
      now = at(t);
      expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.SENT);
    }
    now = at(23 * HOUR);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.FAILED);
    now = at(DAY);
    expect((await r.send(msg, IMM)).status).toBe(MAIL_STATUS.SENT);
  });

  it('counts failed attempts against the budget', async () => {
    const a = fake({ perHour: 2 }, 'fail');
    const r = router([a]);
    await sendTimes(r, 2);
    a.mode = 'ok';
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.NO_BUDGET });
    expect(a.calls).toBe(2);
    expect(await rowsOf(a.name)).toHaveLength(2);
  });
});

describe('no budget anywhere', () => {
  it('IMMEDIATE fails at once, DEFERRABLE is deferred to the earliest free time', async () => {
    const a = fake({ perHour: 2 });
    const b = fake({ perSecond: 1, perHour: 5 });
    const r = router([a, b]);
    now = at(0);
    await r.send(msg, IMM); // a
    now = at(5 * MIN);
    await r.send(msg, IMM); // a
    await r.send(msg, IMM); // b, its second window blocks until 5 min + 1 s
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.NO_BUDGET });
    expect(await r.send(msg, DEF)).toEqual({ status: MAIL_STATUS.DEFERRED, retryAt: at(5 * MIN + SEC) });
    expect([a.calls, b.calls]).toEqual([2, 1]);
  });

  it('retryAt is the time when the oldest counted row of the limiting window leaves it', async () => {
    const a = fake({ perHour: 2 });
    const r = router([a]);
    now = at(0);
    await r.send(msg, IMM);
    now = at(20 * MIN);
    await r.send(msg, IMM);
    now = at(30 * MIN);
    const result = await r.send(msg, DEF);
    expect(result).toEqual({ status: MAIL_STATUS.DEFERRED, retryAt: at(HOUR) });
    now = result.retryAt!;
    expect((await r.send(msg, DEF)).status).toBe(MAIL_STATUS.SENT);
  });

  it('DEFERRABLE is deferred, not failed, when one provider failed and the other has no budget', async () => {
    const a = fake({ perHour: 10 }, 'fail');
    const b = fake({ perHour: 1 });
    const r = router([a, b]);
    await r.send(msg, IMM); // a fails, b sends
    expect(await r.send(msg, DEF)).toEqual({ status: MAIL_STATUS.DEFERRED, retryAt: at(HOUR) });
  });
});

describe('code reserve', () => {
  it('with hourly budget 10 and 20% reserve, DEFERRABLE sends 8, IMMEDIATE 2 more', async () => {
    const a = fake({ perHour: 10 });
    const r = router([a], 20);
    for (let i = 0; i < 8; i++) {
      now = at(i * MIN);
      expect((await r.send(msg, DEF)).status).toBe(MAIL_STATUS.SENT);
    }
    now = at(10 * MIN);
    expect(await r.send(msg, DEF)).toEqual({ status: MAIL_STATUS.DEFERRED, retryAt: at(HOUR) });
    expect((await sendTimes(r, 2, IMM)).map(x => x.status)).toEqual([MAIL_STATUS.SENT, MAIL_STATUS.SENT]);
    expect(await r.send(msg, IMM)).toEqual({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.NO_BUDGET });
    // With 10 rows counted and 8 allowed, three must leave the window: the third oldest is at minute 2.
    expect(await r.send(msg, DEF)).toEqual({ status: MAIL_STATUS.DEFERRED, retryAt: at(2 * MIN + HOUR) });
    expect(a.calls).toBe(10);
  });
});

describe('two router instances on the same database', () => {
  it('never exceed the budget together under many parallel sends', async () => {
    const POOL = 6;
    const dbApp = createTestDb(POOL);
    const dbWorker = createTestDb(POOL);
    try {
      const a = fake({ perHour: 7 });
      const b = fake({ perSecond: 3, perHour: 50 });
      // Separate fakes per instance (separate processes), sharing name and budget.
      const a2 = fake(a.budget, 'ok', a.name);
      const b2 = fake(b.budget, 'ok', b.name);
      const app = router([a, b], 0, dbApp);
      const worker = router([a2, b2], 0, dbWorker);
      const sends = Array.from({ length: 40 }, (_, i) => (i % 2 ? app : worker).send(msg, i % 3 ? IMM : DEF));
      const results = await Promise.all(sends);
      expect(results.filter(x => x.status === MAIL_STATUS.SENT)).toHaveLength(10);
      expect(a.calls + a2.calls).toBe(7);
      expect(b.calls + b2.calls).toBe(3);
      expect(await rowsOf(a.name)).toHaveLength(7);
      expect(await rowsOf(b.name)).toHaveLength(3);
    }
    finally {
      await Promise.all([dbApp.$client.end(), dbWorker.$client.end()]);
    }
  });
});

describe('mail_send holds no personal data', () => {
  it('a sent mail leaves one row with provider, priority, time and outcome only', async () => {
    const a = fake({ perHour: 10 });
    now = at(1234);
    await router([a]).send(msg, IMM);
    const columns = await db.execute<{ column_name: string }>(sql`select column_name from information_schema.columns
      where table_name = 'mail_send' and table_schema = current_schema() order by column_name`);
    expect(columns.rows.map(c => c.column_name)).toEqual(['attempted_at', 'id', 'outcome', 'priority', 'provider']);
    const [row] = await rowsOf(a.name);
    expect(row).toEqual({
      id: expect.any(String),
      provider: a.name,
      priority: MAIL_PRIORITY.IMMEDIATE,
      attemptedAt: at(1234),
      outcome: MAIL_SEND_OUTCOME.SENT,
    });
    expect(JSON.stringify(row)).not.toContain(ADDRESS);
  });
});

describe('purgeMailSend', () => {
  it('deletes rows older than two days and keeps younger ones', async () => {
    const provider = uniqueName();
    const rows = [3 * DAY, 2 * DAY + 1, 2 * DAY - 1, HOUR].map(age => ({
      provider,
      priority: MAIL_PRIORITY.IMMEDIATE,
      attemptedAt: new Date(T0.getTime() - age),
      outcome: MAIL_SEND_OUTCOME.SENT,
    }));
    await db.insert(mailSend).values(rows);
    await purgeMailSend(db, T0);
    const left = (await rowsOf(provider)).map(r => T0.getTime() - r.attemptedAt.getTime()).sort((x, y) => x - y);
    expect(left).toEqual([HOUR, 2 * DAY - 1]);
  });
});
