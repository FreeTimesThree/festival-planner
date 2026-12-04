// Cross-cutting mail tests against real PostgreSQL: login codes through the router while an invitation wave is queued,
// a stopped worker, a bulk add, permanent provider errors and one address in several events. Fake providers with budgets,
// one injected clock, no timers. Own schema with copies of the tables, because the worker claims every due outbox row.
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import * as schema from '../../../server/database/schema';
import { eventInvitation, mailOutbox, mailSend } from '../../../server/database/schema';
import { createResultHook } from '../../../server/worker/compose';
import { eventDeps } from '../../helpers/event-deps';
import { createEvent, createMembership, createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';
import { noLoginMailCap } from '../../helpers/login-mails';
import { EVENT_STATUS, MEMBER_ROLE } from '#shared/domain';
import { addMembers } from '#modules/events';
import { IDENTITY_LIMITS, createRateLimiter, requestCode, settlePendingMail, type IdentityDeps } from '#modules/identity';
import {
  MAIL_FAILURE_REASON, MAIL_SENDER, MAIL_STATUS, OUTBOX_CONFIG, createMailRouter, runQueueOnce, startMailWorker,
  type MailBudget, type MailWorker, type Mailer, type RouterProvider,
} from '#modules/messaging';

const OWN_SCHEMA = `mail_load_${randomBytes(6).toString('hex')}`;
const TABLES = ['person', 'event', 'membership', 'mail_outbox', 'mail_send', 'event_invitation', 'login_code', 'owner_allowlist', 'platform_admin'];
const MIN = 60_000;
const HOUR = 60 * MIN;
const LOGIN_SUBJECTS = ['Dein Anmeldecode', 'Your sign-in code'];

let db: ReturnType<typeof drizzle<typeof schema>>;
let worker: MailWorker | undefined;
// Later than every database default, so rows created "now" by the database are due for the injected clock.
let base: Date;
let now: Date;

beforeAll(async () => {
  const connectionString = inject('testDatabaseUrl');
  const admin = new pg.Pool({ connectionString, max: 1, options: `-c search_path=${inject('testSchema')},public` });
  await admin.query(`CREATE SCHEMA "${OWN_SCHEMA}"`);
  for (const table of TABLES) {
    await admin.query(`CREATE TABLE "${OWN_SCHEMA}"."${table}" (LIKE "${inject('testSchema')}"."${table}" INCLUDING ALL)`);
  }
  await admin.end();
  db = drizzle(new pg.Pool({ connectionString, max: 12, idleTimeoutMillis: 1000, options: `-c search_path=${OWN_SCHEMA},public` }), { schema });
});
afterAll(async () => {
  await db.$client.query(`DROP SCHEMA "${OWN_SCHEMA}" CASCADE`);
  await db.$client.end();
});
beforeEach(async () => {
  base = new Date(Date.now() + HOUR);
  now = base;
  await db.execute(sql.raw(`TRUNCATE ${TABLES.map(t => `"${t}"`).join(', ')}`));
});
afterEach(async () => {
  await worker?.stop();
  worker = undefined;
  vi.restoreAllMocks();
});

type SentMail = { to: string, subject: string, text: string, at: number };
type Fake = RouterProvider & { sent: SentMail[], attempts: number };

/** A provider with a budget that records every accepted mail with the injected time. `fail` lets it refuse every send. */
function fakeProvider(name: string, budget: MailBudget, fail?: (to: string) => ReturnType<Mailer['send']>): Fake {
  const f: Fake = {
    name,
    budget,
    from: { [MAIL_SENDER.CODES]: 'codes@example.net', [MAIL_SENDER.INVITATIONS]: 'invite@example.net' },
    sent: [],
    attempts: 0,
    mailer: {
      async send(message) {
        f.attempts++;
        if (fail) {
          return fail(message.to);
        }
        f.sent.push({ to: message.to, subject: message.subject, text: message.text, at: now.getTime() });
        return { status: MAIL_STATUS.SENT };
      },
    },
  };
  return f;
}

const routerOf = (providers: RouterProvider[], codeReservePercent = 0) =>
  createMailRouter({ db, providers, codeReservePercent, clock: () => now });

function identityDeps(mailer: Mailer): IdentityDeps {
  return {
    db,
    clock: () => now,
    mailer,
    limiter: createRateLimiter(() => now),
    loginMails: noLoginMailCap,
    signals: createRecordingSignals(),
    secret: 'test-secret',
    limits: { ...IDENTITY_LIMITS },
    baseUrl: 'https://example.test',
    random: n => new Uint8Array(randomBytes(n)),
    sleep: async () => {},
  };
}

const hook = createResultHook();
const queueDeps = (router: Mailer, batchSize = 50) => ({ db, router, clock: () => now, onResult: hook, batchSize });

/** Runs passes at the current instant until nothing is due any more; returns the number of mails processed. */
async function drainNow(router: Mailer): Promise<number> {
  let total = 0;
  for (;;) {
    const n = await runQueueOnce(queueDeps(router));
    if (n === 0) {
      return total;
    }
    total += n;
  }
}

const countOutbox = async (status: string) =>
  Number((await db.execute(sql`select count(*) as n from mail_outbox where status = ${status}`)).rows[0]!.n);

/** Advances the clock in steps and drains at each step until no row is queued; returns the number of steps used. */
async function drainOverTime(router: Mailer, stepMs: number, maxSteps = 200): Promise<number> {
  for (let step = 0; step < maxSteps; step++) {
    await drainNow(router);
    if (await countOutbox('queued') === 0) {
      return step + 1;
    }
    now = new Date(now.getTime() + stepMs);
  }
  throw new Error('queue did not drain');
}

/** In no one-hour window (t - 1h, t] a provider accepted more than its hourly budget. */
function expectWithinHourlyBudget(provider: Fake, perHour: number) {
  for (const { at } of provider.sent) {
    const inWindow = provider.sent.filter(s => s.at > at - HOUR && s.at <= at).length;
    expect(inWindow, `${provider.name} at ${at}`).toBeLessThanOrEqual(perHour);
  }
}

function addresses(n: number, tag = randomUUID().slice(0, 8)): string[] {
  return Array.from({ length: n }, (_v, i) => `h${i + 1}-${tag}@example.test`);
}

async function ongoingEvent(overrides: Partial<typeof schema.event.$inferInsert> = {}) {
  const event = await createEvent(db, { status: EVENT_STATUS.ONGOING, name: 'Load Fest', defaultLocale: 'de', ...overrides });
  await createMembership(db, { eventId: event.id, personId: event.ownerId, isManager: true, isOwner: true });
  return event;
}

const isLogin = (m: SentMail) => LOGIN_SUBJECTS.includes(m.subject);

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > until) {
      throw new Error('timeout');
    }
    await new Promise(r => setTimeout(r, 10));
  }
}

describe('login requests while an invitation wave is queued', () => {
  it('all codes go out at once within the reserve, the wave follows over several hours, nothing exceeds a budget or is lost', async () => {
    const perHour = 200;
    const p1 = fakeProvider('load-a', { perHour });
    const p2 = fakeProvider('load-b', { perHour });
    // deferrable mail may use 40% of each hour budget (80), so the two providers always keep 240 slots for 150 codes
    const router = routerOf([p1, p2], 60);

    const event = await ongoingEvent();
    const invited = addresses(300);
    await addMembers(eventDeps(db, { clock: () => now }), { eventId: event.id, addresses: invited, role: MEMBER_ROLE.HELPER });
    expect(await countOutbox('queued')).toBe(300);

    const known = await Promise.all(addresses(150, 'login').map(email =>
      createPerson(db, { email, locale: Math.random() < 0.5 ? 'de' : 'en' })));
    const deps = identityDeps(router);
    let draining = true;
    const wave = (async () => {
      while (draining) {
        await runQueueOnce(queueDeps(router, 20));
      }
    })();
    await Promise.all(known.map(p => requestCode(deps, { address: p.email, ip: null })));
    await settlePendingMail();
    draining = false;
    await wave;

    // every login address got exactly one code mail, immediately (at the start instant), none was refused for budget
    const codes = [...p1.sent, ...p2.sent].filter(isLogin);
    expect(codes).toHaveLength(150);
    expect(new Set(codes.map(c => c.to)).size).toBe(150);
    expect(codes.every(c => c.at === base.getTime())).toBe(true);
    expect(deps.signals.summary().counts.request_error ?? 0).toBe(0);
    // the wave could not finish in that hour: deferred rows wait for budget
    const invitationsAtStart = [...p1.sent, ...p2.sent].filter(m => !isLogin(m)).length;
    expect(invitationsAtStart).toBeLessThanOrEqual(2 * 80);
    expect(await countOutbox('queued')).toBe(300 - invitationsAtStart);

    const steps = await drainOverTime(router, 5 * MIN);
    expect(steps).toBeGreaterThan(1);
    expect(await countOutbox('sent')).toBe(300);
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.state, 'sent'))).toHaveLength(300);
    const invites = [...p1.sent, ...p2.sent].filter(m => !isLogin(m));
    expect(invites).toHaveLength(300);
    expect(new Set(invites.map(m => m.to))).toEqual(new Set(invited));
    expectWithinHourlyBudget(p1, perHour);
    expectWithinHourlyBudget(p2, perHour);
    // the budget log agrees with what the providers accepted
    const logged = await db.select().from(mailSend);
    expect(logged.filter(l => l.outcome === 'sent')).toHaveLength(450);
  }, 120_000);
});

describe('worker stopped', () => {
  it('the queue grows while logins keep working; a restarted worker drains it', async () => {
    const provider = fakeProvider('stopped', { perHour: 1000 });
    const router = routerOf([provider]);
    const event = await ongoingEvent();
    const deps = identityDeps(router);

    // no worker: three adds, three login rounds
    const queued: string[] = [];
    for (let round = 0; round < 3; round++) {
      const batch = addresses(40);
      queued.push(...batch);
      await addMembers(eventDeps(db, { clock: () => now }), { eventId: event.id, addresses: batch, role: MEMBER_ROLE.HELPER });
      const person = await createPerson(db);
      await requestCode(deps, { address: person.email, ip: null });
      await settlePendingMail();
      expect(provider.sent.filter(isLogin).at(-1)?.to).toBe(person.email);
      expect(await countOutbox('queued')).toBe((round + 1) * 40);
    }
    expect(provider.sent.filter(m => !isLogin(m))).toHaveLength(0);

    worker = startMailWorker({ db, router, clock: () => now, onResult: hook, pollMs: 10, batchSize: 25, log: () => {} });
    await waitFor(async () => (await countOutbox('sent')) === 120);
    await worker.stop();
    worker = undefined;
    expect(new Set(provider.sent.filter(m => !isLogin(m)).map(m => m.to))).toEqual(new Set(queued));
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.state, 'sent'))).toHaveLength(120);
  }, 60_000);
});

describe('bulk add in an ongoing event', () => {
  it('queues 1000 invitations in one transaction and the worker sends within the budget over several runs', async () => {
    const perHour = 300;
    const provider = fakeProvider('bulk', { perHour });
    const router = routerOf([provider]);
    const event = await ongoingEvent();
    const list = addresses(1000);

    await addMembers(eventDeps(db, { clock: () => now }), { eventId: event.id, addresses: list, role: MEMBER_ROLE.HELPER });

    const rows = await db.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id));
    expect(rows).toHaveLength(1000);
    expect(rows.every(r => r.status === 'queued')).toBe(true);
    // one transaction: the database stamps all rows with the same transaction time
    expect(new Set(rows.map(r => r.createdAt.getTime())).size).toBe(1);
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.eventId, event.id))).toHaveLength(1000);

    const steps = await drainOverTime(router, 10 * MIN);
    expect(steps).toBeGreaterThan(3);
    expect(provider.sent).toHaveLength(1000);
    expect(new Set(provider.sent.map(m => m.to))).toEqual(new Set(list));
    expectWithinHourlyBudget(provider, perHour);
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.state, 'sent'))).toHaveLength(1000);
  }, 180_000);
});

describe('permanent provider errors', () => {
  it('ends the invitation failed after the attempt limit; neither logs nor last_error carry the address or the mail text', async () => {
    const out: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void out.push(args.map(String).join(' ')));
    }
    const event = await ongoingEvent({ name: 'Secret Fest' });
    const address = `leaky.person-${randomUUID().slice(0, 8)}@example.test`;
    // adapters report a fixed reason code (contract of MailResult); a throwing one may carry the address in its message
    const refusing = fakeProvider('refuse', {}, async () => ({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR }));
    const throwing: RouterProvider = {
      name: 'throws',
      budget: {},
      mailer: { send: async (message) => {
        throw new Error(`connection lost for ${message.to}: ${message.text}`);
      } },
    };
    const router = routerOf([refusing, throwing]);
    await addMembers(eventDeps(db, { clock: () => now }), { eventId: event.id, addresses: [address], role: MEMBER_ROLE.HELPER });
    const [queued] = await db.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id));
    const mailText = queued!.body;

    for (let attempt = 1; attempt < OUTBOX_CONFIG.maxAttempts; attempt++) {
      await runQueueOnce(queueDeps(router));
      const [row] = await db.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id));
      expect(row!.status).toBe('queued');
      expect(row!.attempts).toBe(attempt);
      expect((await db.select().from(eventInvitation))[0]!.state).toBe('queued');
      now = new Date(row!.nextAttemptAt.getTime() + 1000);
    }
    await runQueueOnce(queueDeps(router));

    const [row] = await db.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id));
    expect(row!.status).toBe('failed');
    expect(row!.attempts).toBe(OUTBOX_CONFIG.maxAttempts);
    expect(row!.lastError).toBe(MAIL_FAILURE_REASON.TRANSPORT_ERROR);
    expect((await db.select().from(eventInvitation))[0]!.state).toBe('failed');
    expect(refusing.attempts).toBe(OUTBOX_CONFIG.maxAttempts);

    expect(out.length).toBeGreaterThan(0);
    const everything = [row!.lastError ?? '', ...out].join('\n');
    expect(everything).not.toContain(address);
    expect(everything).not.toContain('leaky.person');
    for (const line of mailText.split('\n').filter(l => l.trim().length > 10)) {
      expect(everything).not.toContain(line);
    }
  });
});

describe('one address in several events', () => {
  it('is invited once per event, in the language of person.locale (event default for a person without one)', async () => {
    const provider = fakeProvider('multi', {});
    const router = routerOf([provider]);
    const eventA = await ongoingEvent({ name: 'Alpha Fest', defaultLocale: 'de' });
    const eventB = await ongoingEvent({ name: 'Beta Fest', defaultLocale: 'de' });
    const english = await createPerson(db, { email: `en-${randomUUID().slice(0, 8)}@example.test`, locale: 'en' });
    const noLocale = await createPerson(db, { email: `nl-${randomUUID().slice(0, 8)}@example.test`, locale: null });
    const deps = eventDeps(db, { clock: () => now });
    const input = { addresses: [english.email, noLocale.email], role: MEMBER_ROLE.HELPER };

    await addMembers(deps, { eventId: eventA.id, ...input });
    await addMembers(deps, { eventId: eventB.id, ...input });
    // adding them again changes nothing
    await addMembers(deps, { eventId: eventA.id, ...input });

    const rows = await db.select().from(mailOutbox);
    expect(rows).toHaveLength(4);
    expect(await db.select().from(eventInvitation)).toHaveLength(4);

    await drainNow(router);
    const subject = (to: string) => provider.sent.filter(m => m.to === to).map(m => m.subject).sort();
    expect(subject(english.email)).toEqual(['Invitation: Alpha Fest', 'Invitation: Beta Fest']);
    expect(subject(noLocale.email)).toEqual(['Einladung: Alpha Fest', 'Einladung: Beta Fest']);
    expect(await db.select().from(eventInvitation).where(eq(eventInvitation.state, 'sent'))).toHaveLength(4);
  });
});
