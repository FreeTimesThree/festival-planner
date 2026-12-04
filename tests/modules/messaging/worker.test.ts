// Mail worker loop against real PostgreSQL with a fake router and a short poll interval.
import { randomBytes } from 'node:crypto';
import { inArray, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, inject } from 'vitest';
import * as schema from '../../../server/database/schema';
import { mailOutbox, mailSend } from '../../../server/database/schema';
import { MAIL_OUTBOX_STATUS } from '#shared/domain/mail-outbox-status';
import { MAIL_SEND_OUTCOME } from '#shared/domain/mail-send-outcome';
import { MAIL_PRIORITY, MAIL_STATUS, startMailWorker, type MailResult, type MailRouter, type MailWorker } from '#modules/messaging';

const MARK = 'worker-test.example';
const DAY = 86_400_000;

// The worker claims every due row and purges old rows of the whole table, so it runs in its own schema with copies
// of the two tables; the other messaging tests share the test schema and must not see it.
const OWN_SCHEMA = `worker_test_${randomBytes(6).toString('hex')}`;

let db: ReturnType<typeof drizzle<typeof schema>>;
let worker: MailWorker | undefined;

beforeAll(async () => {
  const connectionString = inject('testDatabaseUrl');
  const admin = new pg.Pool({ connectionString, max: 1, options: `-c search_path=${inject('testSchema')},public` });
  await admin.query(`CREATE SCHEMA "${OWN_SCHEMA}"`);
  for (const table of ['mail_outbox', 'mail_send']) {
    await admin.query(`CREATE TABLE "${OWN_SCHEMA}"."${table}" (LIKE "${inject('testSchema')}"."${table}" INCLUDING ALL)`);
  }
  await admin.end();
  db = drizzle(new pg.Pool({ connectionString, max: 4, idleTimeoutMillis: 1000, options: `-c search_path=${OWN_SCHEMA},public` }), { schema });
});
afterAll(async () => {
  await db.$client.query(`DROP SCHEMA "${OWN_SCHEMA}" CASCADE`);
  await db.$client.end();
});
afterEach(async () => {
  await worker?.stop();
  worker = undefined;
  await db.delete(mailOutbox).where(like(mailOutbox.toAddress, `%@${MARK}`));
});

async function queue(n: number): Promise<void> {
  await db.insert(mailOutbox).values(Array.from({ length: n }, (_v, i) => ({
    kind: 'login_code', toAddress: `p${i}@${MARK}`, subject: 's', body: 'b', priority: MAIL_PRIORITY.DEFERRABLE,
  })));
}

async function statuses(): Promise<string[]> {
  const rows = await db.select({ status: mailOutbox.status }).from(mailOutbox).where(like(mailOutbox.toAddress, `%@${MARK}`));
  return rows.map(r => r.status);
}

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() > until) {
      throw new Error('timeout');
    }
    await new Promise(r => setTimeout(r, 10));
  }
}

const SENT: MailResult = { status: MAIL_STATUS.SENT, provider: 'fake' };

describe('mail worker', () => {
  it('drains queued rows, also those added later', async () => {
    const router: MailRouter = { send: async () => SENT };
    await queue(3);
    worker = startMailWorker({ db, router, pollMs: 20, batchSize: 2, log: () => {} });
    await waitFor(async () => (await statuses()).every(s => s === MAIL_OUTBOX_STATUS.SENT));
    await queue(1);
    await waitFor(async () => (await statuses()).length === 4 && (await statuses()).every(s => s === MAIL_OUTBOX_STATUS.SENT));
  });

  it('stop() resolves only after the running send and leaves nothing running', async () => {
    let release!: () => void;
    let started!: () => void;
    const startedP = new Promise<void>((r) => {
      started = r;
    });
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const router: MailRouter = {
      async send() {
        started();
        await gate;
        return SENT;
      },
    };
    await queue(2);
    worker = startMailWorker({ db, router, pollMs: 20, batchSize: 1, log: () => {} });
    await startedP;
    let stopped = false;
    const stopping = worker.stop().then(() => {
      stopped = true;
    });
    await new Promise(r => setTimeout(r, 100));
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(stopped).toBe(true);
    // the second row was not claimed after stop
    expect((await statuses()).sort()).toEqual([MAIL_OUTBOX_STATUS.QUEUED, MAIL_OUTBOX_STATUS.SENT]);
    // idle worker: stop returns at once, no pending poll timer delays it
    const idle = startMailWorker({ db, router: { send: async () => SENT }, pollMs: 60_000, log: () => {} });
    await new Promise(r => setTimeout(r, 50));
    const t0 = Date.now();
    await idle.stop();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('runs the retention in chunks at start and at most once per interval', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 10 * DAY);
    const rows = Array.from({ length: 5 }, (_v, i) => ({
      kind: 'login_code', toAddress: `old${i}@${MARK}`, subject: 's', body: 'b', priority: MAIL_PRIORITY.DEFERRABLE,
      status: MAIL_OUTBOX_STATUS.SENT, sentAt: old, createdAt: old,
    }));
    const inserted = await db.insert(mailOutbox).values(rows).returning({ id: mailOutbox.id });
    const log: string[] = [];
    let offset = 0;
    const router: MailRouter = { send: async () => SENT };
    worker = startMailWorker({
      db, router, pollMs: 20, clock: () => new Date(Date.now() + offset), retentionIntervalMs: 3_600_000, purgeChunkSize: 2, log: l => log.push(l),
    });
    await waitFor(async () => (await db.select({ id: mailOutbox.id }).from(mailOutbox).where(inArray(mailOutbox.id, inserted.map(r => r.id)))).length === 0);
    expect(log).toContain('mail worker retention: outbox_deleted=5 send_log_deleted=0');
    // within the hour: no second run
    await queue(1);
    await waitFor(async () => (await statuses()).every(s => s === MAIL_OUTBOX_STATUS.SENT));
    expect(log.filter(l => l.startsWith('mail worker retention'))).toHaveLength(1);
    // an hour later the budget log older than two days is purged too
    const [attempt] = await db.insert(mailSend).values({
      provider: 'worker-test', priority: MAIL_PRIORITY.DEFERRABLE, attemptedAt: new Date(now.getTime() - 3 * DAY), outcome: MAIL_SEND_OUTCOME.SENT,
    }).returning({ id: mailSend.id });
    offset = 3_700_000;
    await waitFor(async () => log.filter(l => l.startsWith('mail worker retention')).length === 2);
    expect(log.at(-1)).toBe('mail worker retention: outbox_deleted=0 send_log_deleted=1');
    expect(attempt).toBeDefined();
  });
});
