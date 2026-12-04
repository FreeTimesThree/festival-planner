// Invitations through the real worker pass (queue, router with a file provider, result hook). Own schema with copies of
// the tables involved, because the worker claims every due outbox row of the schema it runs in.
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import * as schema from '../../../server/database/schema';
import { eventInvitation, mailOutbox } from '../../../server/database/schema';
import { createResultHook } from '../../../server/worker/compose';
import { eventDeps } from '../../helpers/event-deps';
import { createEvent, createMembership } from '../../helpers/factories';
import { readMails } from '../../helpers/mail';
import { EVENT_STATUS, MEMBER_ROLE } from '#shared/domain';
import { addMembers } from '#modules/events';
import {
  createMailRouter, createProviderMailer, MAIL_FAILURE_REASON, MAIL_SENDER, MAIL_STATUS, OUTBOX_CONFIG, runQueueOnce,
} from '#modules/messaging';

const OWN_SCHEMA = `invite_test_${randomBytes(6).toString('hex')}`;
const TABLES = ['person', 'event', 'membership', 'mail_outbox', 'mail_send', 'event_invitation'];

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  const connectionString = inject('testDatabaseUrl');
  const admin = new pg.Pool({ connectionString, max: 1, options: `-c search_path=${inject('testSchema')},public` });
  await admin.query(`CREATE SCHEMA "${OWN_SCHEMA}"`);
  for (const table of TABLES) {
    await admin.query(`CREATE TABLE "${OWN_SCHEMA}"."${table}" (LIKE "${inject('testSchema')}"."${table}" INCLUDING ALL)`);
  }
  await admin.end();
  db = drizzle(new pg.Pool({ connectionString, max: 4, idleTimeoutMillis: 1000, options: `-c search_path=${OWN_SCHEMA},public` }), { schema });
});
afterAll(async () => {
  await db.$client.query(`DROP SCHEMA "${OWN_SCHEMA}" CASCADE`);
  await db.$client.end();
});

async function openEvent() {
  const event = await createEvent(db, { status: EVENT_STATUS.ONGOING, name: 'Worker Fest' });
  await createMembership(db, { eventId: event.id, personId: event.ownerId, isManager: true, isOwner: true });
  const address = `${randomBytes(4).toString('hex')}@example.test`;
  const [entry] = await addMembers(eventDeps(db), { eventId: event.id, addresses: [address], role: MEMBER_ROLE.HELPER });
  return { event, address, personId: entry!.personId };
}

const stateOf = async (eventId: string) => (await db.select().from(eventInvitation).where(eq(eventInvitation.eventId, eventId)))[0]!.state;

describe('invitations through the worker', () => {
  it('one pass with the file provider ends with state sent and the mail in the provider folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'invite-'));
    const router = createMailRouter({
      db, codeReservePercent: 0, providers: [{ name: 'file', mailer: createProviderMailer({ name: 'file', type: 'file', fileDir: dir, budget: {} }, 'test'), budget: {}, from: { [MAIL_SENDER.INVITATIONS]: 'invite@example.test' } }],
    });
    const { event, address } = await openEvent();
    expect(await stateOf(event.id)).toBe('queued');

    await runQueueOnce({ db, router, clock: () => new Date(), onResult: createResultHook(), batchSize: 50 });

    expect(await stateOf(event.id)).toBe('sent');
    const mails = (await readMails(dir)).filter(m => m.to === address);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('Einladung: Worker Fest');
  });

  it('a failing provider after commit leaves the member added; the invitation stays queued, then failed at the attempt limit', async () => {
    const router = createMailRouter({
      db, codeReservePercent: 0,
      providers: [{ name: 'broken', budget: {}, mailer: { send: async () => ({ status: MAIL_STATUS.FAILED, reason: MAIL_FAILURE_REASON.TRANSPORT_ERROR }) } }],
    });
    const { event, personId } = await openEvent();
    let now = new Date(Date.now() + 1000);
    for (let attempt = 1; attempt < OUTBOX_CONFIG.maxAttempts; attempt++) {
      await runQueueOnce({ db, router, clock: () => now, onResult: createResultHook(), batchSize: 50 });
      expect(await stateOf(event.id)).toBe('queued');
      const [row] = await db.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id));
      now = new Date(row!.nextAttemptAt.getTime() + 1000);
    }
    await runQueueOnce({ db, router, clock: () => now, onResult: createResultHook(), batchSize: 50 });
    expect(await stateOf(event.id)).toBe('failed');
    const members = await db.select().from(schema.membership).where(eq(schema.membership.eventId, event.id));
    expect(members.map(m => m.personId)).toContain(personId);
  });
});
