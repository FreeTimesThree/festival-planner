// Mail outbox queue against real PostgreSQL with a fake router. Each test uses its own recipient marker.
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailOutbox } from '../../../server/database/schema';
import { MAIL_OUTBOX_STATUS } from '#shared/domain/mail-outbox-status';
import {
  MAIL_FAILURE_REASON, MAIL_OUTBOX_KIND, MAIL_PRIORITY, MAIL_SENDER, MAIL_STATUS,
  enqueueMail, purgeOutbox, runQueueOnce, senderForKind,
  type MailMessage, type MailResult, type MailRouter, type MailSendOptions, type OutboxResultHook,
} from '#modules/messaging';
import { createTestDb } from '../../helpers/db';

const T0 = new Date('2026-06-01T12:00:00Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ADDRESS = 'secret.person@example.org';
const TEXT = 'very private mail text';

let db: ReturnType<typeof createTestDb>;
let warn: ReturnType<typeof vi.spyOn>;
let ids: string[];

beforeAll(() => {
  db = createTestDb(6);
});
afterAll(() => db.$client.end());
beforeEach(() => {
  ids = [];
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  for (const call of warn.mock.calls) {
    expect(call.join(' ')).not.toContain(ADDRESS);
    expect(call.join(' ')).not.toContain(TEXT);
  }
  vi.restoreAllMocks();
  if (ids.length > 0) {
    await db.delete(mailOutbox).where(inArray(mailOutbox.id, ids));
  }
});

type FakeRouter = MailRouter & { calls: { message: MailMessage, options: MailSendOptions }[] };

function fakeRouter(respond: (n: number) => MailResult | Promise<MailResult>): FakeRouter {
  const calls: FakeRouter['calls'] = [];
  return {
    calls,
    async send(message, options) {
      calls.push({ message, options });
      return respond(calls.length);
    },
  };
}

const SENT: MailResult = { status: MAIL_STATUS.SENT, provider: 'fake' };

async function add(values: Partial<typeof mailOutbox.$inferInsert> = {}): Promise<string> {
  const [row] = await db.insert(mailOutbox).values({
    kind: 'login_code', toAddress: ADDRESS, subject: 'Subject', body: TEXT, priority: MAIL_PRIORITY.DEFERRABLE,
    nextAttemptAt: new Date(T0.getTime() - MIN), ...values,
  }).returning({ id: mailOutbox.id });
  ids.push(row!.id);
  return row!.id;
}

async function load(id: string) {
  const [row] = await db.select().from(mailOutbox).where(eq(mailOutbox.id, id));
  return row!;
}

const run = (router: MailRouter, extra: { onResult?: OutboxResultHook, now?: Date, batchSize?: number } = {}) =>
  runQueueOnce({ db, router, clock: () => extra.now ?? T0, onResult: extra.onResult, batchSize: extra.batchSize ?? 50 });

describe('sender per kind', () => {
  it('uses the invitation sender for invitations only', () => {
    expect(senderForKind(MAIL_OUTBOX_KIND.INVITATION)).toBe(MAIL_SENDER.INVITATIONS);
    expect(senderForKind('login_code')).toBe(MAIL_SENDER.CODES);
    expect(senderForKind('anything')).toBe(MAIL_SENDER.CODES);
  });
});

describe('enqueueMail', () => {
  it('leaves no row after a rollback and one queued row after a commit', async () => {
    const mail = { kind: 'login_code', to: ADDRESS, subject: 'S', text: TEXT };
    let rolledBackId = '';
    await expect(db.transaction(async (tx) => {
      rolledBackId = await enqueueMail(tx, mail);
      throw new Error('abort');
    })).rejects.toThrow('abort');
    expect(await db.select().from(mailOutbox).where(eq(mailOutbox.id, rolledBackId))).toHaveLength(0);

    const id = await db.transaction(tx => enqueueMail(tx, mail));
    ids.push(id);
    const row = await load(id);
    expect(row.status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
    expect(row.priority).toBe(MAIL_PRIORITY.DEFERRABLE);
    expect(row.attempts).toBe(0);
  });
});

describe('runQueueOnce', () => {
  it('sends due rows with the sender of the kind and marks them sent', async () => {
    const a = await add();
    const b = await add({ kind: MAIL_OUTBOX_KIND.INVITATION });
    const router = fakeRouter(() => SENT);
    await run(router);
    for (const id of [a, b]) {
      const row = await load(id);
      expect(row.status).toBe(MAIL_OUTBOX_STATUS.SENT);
      expect(row.provider).toBe('fake');
      expect(row.sentAt).toEqual(T0);
    }
    const mine = router.calls.filter(c => c.message.to === ADDRESS);
    expect(mine.every(c => c.options.priority === MAIL_PRIORITY.DEFERRABLE)).toBe(true);
    expect(mine.map(c => c.options.sender).sort()).toEqual([MAIL_SENDER.CODES, MAIL_SENDER.INVITATIONS]);
  });

  it('does not claim a row with a future next_attempt_at', async () => {
    const id = await add({ nextAttemptAt: new Date(T0.getTime() + MIN) });
    const router = fakeRouter(() => SENT);
    await run(router);
    expect((await load(id)).status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
    await run(router, { now: new Date(T0.getTime() + 2 * MIN) });
    expect((await load(id)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
  });

  it('claims the oldest next_attempt_at first within the batch', async () => {
    const newer = await add({ toAddress: 'newer@example.org', nextAttemptAt: new Date(T0.getTime() - MIN) });
    const older = await add({ toAddress: 'older@example.org', nextAttemptAt: new Date(T0.getTime() - 60 * MIN) });
    const router = fakeRouter(() => SENT);
    // Other rows of the shared table may be due as well; only the relative order of ours is checked.
    await run(router, { batchSize: 1000 });
    const order = router.calls.map(c => c.message.to);
    expect(order.indexOf('older@example.org')).toBeLessThan(order.indexOf('newer@example.org'));
    expect((await load(older)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
    expect((await load(newer)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
  });

  it('never sends one row twice when two runs overlap', async () => {
    const id = await add({ toAddress: `${randomUUID()}@example.org` });
    const to = (await load(id)).toAddress;
    const gate = new Promise<void>(resolve => setTimeout(resolve, 150));
    const router = fakeRouter(async () => {
      await gate;
      return SENT;
    });
    await Promise.all([run(router), run(router)]);
    expect(router.calls.filter(c => c.message.to === to)).toHaveLength(1);
    expect((await load(id)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
  });

  it('backs off 1, 5, 30, 120 minutes and fails at the fifth failure without leaking address or text', async () => {
    const id = await add();
    const router = fakeRouter(() => ({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR }));
    let now = T0;
    for (const minutes of [1, 5, 30, 120]) {
      await run(router, { now });
      const row = await load(id);
      expect(row.status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
      expect(row.nextAttemptAt).toEqual(new Date(now.getTime() + minutes * MIN));
      expect(row.lastError).toBe(MAIL_FAILURE_REASON.TRANSPORT_ERROR);
      now = row.nextAttemptAt;
    }
    expect((await load(id)).attempts).toBe(4);
    await run(router, { now });
    const row = await load(id);
    expect(row.status).toBe(MAIL_OUTBOX_STATUS.FAILED);
    expect(row.attempts).toBe(5);
    expect(row.lastError).not.toContain('@');
    expect(row.lastError).not.toContain(TEXT);
  });

  it('records only the error class when the router throws', async () => {
    const id = await add();
    const router: MailRouter = {
      async send() {
        throw new TypeError(`boom for ${ADDRESS} ${TEXT}`);
      },
    };
    await run(router);
    const row = await load(id);
    expect(row.lastError).toBe('TypeError');
    expect(row.attempts).toBe(1);
    expect(row.status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
  });

  it('keeps attempts and uses retryAt for a deferred result', async () => {
    const id = await add({ attempts: 2 });
    const retryAt = new Date(T0.getTime() + 17 * MIN);
    await run(fakeRouter(() => ({ status: MAIL_STATUS.DEFERRED, retryAt })));
    const row = await load(id);
    expect(row.status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
    expect(row.attempts).toBe(2);
    expect(row.nextAttemptAt).toEqual(retryAt);
  });

  it('re-queues rows stuck in sending for more than 10 minutes, not younger ones', async () => {
    const old = await add({ status: MAIL_OUTBOX_STATUS.SENDING, claimedAt: new Date(T0.getTime() - 11 * MIN) });
    const young = await add({ status: MAIL_OUTBOX_STATUS.SENDING, claimedAt: new Date(T0.getTime() - 9 * MIN) });
    await run(fakeRouter(() => SENT), { batchSize: 0 });
    expect((await load(old)).status).toBe(MAIL_OUTBOX_STATUS.QUEUED);
    expect((await load(young)).status).toBe(MAIL_OUTBOX_STATUS.SENDING);
  });
});

describe('onResult hook', () => {
  it('is called once per final outcome, in the status transaction, not for retries', async () => {
    const sentId = await add();
    const calls: { id: string, status: string }[] = [];
    const hook: OutboxResultHook = async (tx, row, outcome) => {
      // Same transaction: the status update is already visible here, and not yet outside.
      const [inTx] = await tx.select().from(mailOutbox).where(eq(mailOutbox.id, row.id));
      expect(inTx!.status).toBe(outcome.status);
      const [outside] = await db.select().from(mailOutbox).where(eq(mailOutbox.id, row.id));
      expect(outside!.status).toBe(MAIL_OUTBOX_STATUS.SENDING);
      calls.push({ id: row.id, status: outcome.status });
    };
    await run(fakeRouter(() => SENT), { onResult: hook });
    expect(calls.filter(c => c.id === sentId)).toEqual([{ id: sentId, status: 'sent' }]);

    const retryId = await add();
    const failing = fakeRouter(() => ({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR }));
    await run(failing, { onResult: hook });
    expect(calls.filter(c => c.id === retryId)).toHaveLength(0);

    const lastId = await add({ attempts: 4 });
    await run(failing, { onResult: hook });
    expect(calls.filter(c => c.id === lastId)).toEqual([{ id: lastId, status: 'failed' }]);
  });

  it('keeps the status update when the hook throws or runs a failing statement', async () => {
    const a = await add();
    const b = await add();
    let n = 0;
    const hook: OutboxResultHook = async (tx) => {
      n += 1;
      if (n % 2 === 1) {
        throw new RangeError(`hook ${ADDRESS}`);
      }
      await tx.execute('select * from table_that_does_not_exist');
    };
    await run(fakeRouter(() => SENT), { onResult: hook });
    expect((await load(a)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
    expect((await load(b)).status).toBe(MAIL_OUTBOX_STATUS.SENT);
    expect(warn).toHaveBeenCalled();
  });
});

describe('purgeOutbox', () => {
  it('deletes old sent and failed rows and keeps the rest', async () => {
    const ago = (ms: number) => new Date(T0.getTime() - ms);
    const oldSent = await add({ status: MAIL_OUTBOX_STATUS.SENT, sentAt: ago(7 * DAY + MIN) });
    const newSent = await add({ status: MAIL_OUTBOX_STATUS.SENT, sentAt: ago(6 * DAY) });
    const oldFailed = await add({ status: MAIL_OUTBOX_STATUS.FAILED, createdAt: ago(30 * DAY + MIN) });
    const newFailed = await add({ status: MAIL_OUTBOX_STATUS.FAILED, createdAt: ago(29 * DAY) });
    const oldQueued = await add({ createdAt: ago(60 * DAY), nextAttemptAt: ago(-DAY) });
    const oldSending = await add({ status: MAIL_OUTBOX_STATUS.SENDING, createdAt: ago(60 * DAY), claimedAt: T0 });
    await purgeOutbox(db, T0);
    const left = (await db.select({ id: mailOutbox.id }).from(mailOutbox).where(inArray(mailOutbox.id, [
      oldSent, newSent, oldFailed, newFailed, oldQueued, oldSending,
    ]))).map(r => r.id).sort();
    expect(left).toEqual([newSent, newFailed, oldQueued, oldSending].sort());
  });
});
