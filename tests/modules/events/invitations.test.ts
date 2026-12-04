// Invitation mails of the events module against real PostgreSQL (nothing is sent: only the queue is looked at).
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventInvitation, mailOutbox, membership } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { eventDeps, TEST_BASE_URL } from '../../helpers/event-deps';
import { createEvent, createMember, createMembership, createPerson } from '../../helpers/factories';
import { EVENT_STATUS, MEMBER_ROLE } from '#shared/domain';
import {
  addMembers,
  EventArchivedError,
  InvitationNotAllowedError,
  InvitationRateLimitedError,
  MemberNotFoundError,
  recordInvitationResult,
  removeMember,
  resendInvitation,
  setEventStatus,
  setMemberRole,
} from '#modules/events';
import { MAIL_OUTBOX_KIND } from '#modules/messaging';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const T0 = new Date('2026-06-01T12:00:00Z');

function addresses(n: number): string[] {
  const tag = randomUUID().slice(0, 8);
  return Array.from({ length: n }, (_, i) => `i${i + 1}-${tag}@example.test`);
}

async function eventWithOwner(status: (typeof EVENT_STATUS)[keyof typeof EVENT_STATUS] = EVENT_STATUS.ONGOING, overrides = {}) {
  const event = await createEvent(db, { status, name: 'Bike Festival', defaultLocale: 'de', ...overrides });
  await createMembership(db, { eventId: event.id, personId: event.ownerId, isManager: true, isOwner: true });
  return event;
}

const invitations = (eventId: string) => db.select().from(eventInvitation).where(eq(eventInvitation.eventId, eventId));
const outbox = (eventId: string) => db.select().from(mailOutbox).where(eq(mailOutbox.eventId, eventId));

describe('invitations on add', () => {
  it('ongoing: three new addresses queue three invitations in the recipient language, link without code', async () => {
    const event = await eventWithOwner();
    const [a, b, c] = addresses(3) as [string, string, string];
    await createPerson(db, { email: b, locale: 'en' });

    await addMembers(eventDeps(db), { eventId: event.id, addresses: [a, b, c], role: MEMBER_ROLE.HELPER });

    const rows = await outbox(event.id);
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.kind === MAIL_OUTBOX_KIND.INVITATION && r.status === 'queued')).toBe(true);
    const to = (address: string) => rows.find(r => r.toAddress === address)!;
    expect(to(a).subject).toBe('Einladung: Bike Festival');
    expect(to(c).subject).toBe('Einladung: Bike Festival');
    expect(to(b).subject).toBe('Invitation: Bike Festival');
    for (const address of [a, b, c]) {
      const body = to(address).body;
      expect(body).toContain(`${TEST_BASE_URL}/login#address=${encodeURIComponent(address)}`);
      expect(body).not.toContain('code=');
    }
    const inv = await invitations(event.id);
    expect(inv).toHaveLength(3);
    expect(inv.every(i => i.state === 'queued')).toBe(true);
    expect(new Set(inv.map(i => i.outboxId))).toEqual(new Set(rows.map(r => r.id)));
  });

  it('a known locale wins over the event default, an unknown one falls back to it', async () => {
    const event = await eventWithOwner(EVENT_STATUS.ONGOING, { defaultLocale: 'en' });
    const [a, b] = addresses(2) as [string, string];
    await createPerson(db, { email: a, locale: 'de' });
    await addMembers(eventDeps(db), { eventId: event.id, addresses: [a, b], role: MEMBER_ROLE.MANAGER });
    const rows = await outbox(event.id);
    expect(rows.find(r => r.toAddress === a)!.subject).toBe('Einladung: Bike Festival');
    const english = rows.find(r => r.toAddress === b)!;
    expect(english.subject).toBe('Invitation: Bike Festival');
    expect(english.body).toContain('as manager');
  });

  it('a rolled-back add leaves no outbox row and no invitation row', async () => {
    const event = await eventWithOwner();
    const [a] = addresses(1) as [string];
    const deps = eventDeps(db);
    await expect(db.transaction(async (tx) => {
      // a nested transaction (savepoint) inside a caller transaction that fails afterwards
      await addMembers({ ...deps, db: tx as unknown as typeof db }, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.HELPER });
      expect(await tx.select().from(mailOutbox).where(eq(mailOutbox.eventId, event.id))).toHaveLength(1);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await outbox(event.id)).toHaveLength(0);
    expect(await invitations(event.id)).toHaveLength(0);
    expect(await db.select().from(membership).where(eq(membership.eventId, event.id))).toHaveLength(1);
  });

  it('concept: adding people queues nothing; opening queues once for everyone not invited, never for the owner', async () => {
    const event = await eventWithOwner(EVENT_STATUS.CONCEPT);
    const list = addresses(3);
    await addMembers(eventDeps(db), { eventId: event.id, addresses: list, role: MEMBER_ROLE.HELPER });
    expect(await outbox(event.id)).toHaveLength(0);
    expect(await invitations(event.id)).toHaveLength(0);

    await setEventStatus(eventDeps(db), { eventId: event.id, status: EVENT_STATUS.ONGOING });
    const rows = await outbox(event.id);
    expect(rows.map(r => r.toAddress).sort()).toEqual([...list].sort());
    expect(await invitations(event.id)).toHaveLength(3);

    // back to concept and open again: nobody is invited twice
    await setEventStatus(eventDeps(db), { eventId: event.id, status: EVENT_STATUS.CONCEPT });
    await setEventStatus(eventDeps(db), { eventId: event.id, status: EVENT_STATUS.ONGOING });
    expect(await outbox(event.id)).toHaveLength(3);
  });

  it('remove and add again (Undo), promotion and adding the same address twice queue nothing new', async () => {
    const event = await eventWithOwner();
    const manager = await createMember(db, event, { isManager: true });
    const [a] = addresses(1) as [string];
    const deps = eventDeps(db);
    const [added] = await addMembers(deps, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    expect(await outbox(event.id)).toHaveLength(1);

    await removeMember(deps, { eventId: event.id, personId: added!.personId, actorId: manager.id });
    await addMembers(deps, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    await addMembers(deps, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    await addMembers(deps, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.MANAGER });
    await setMemberRole(deps, { eventId: event.id, personId: added!.personId, role: MEMBER_ROLE.HELPER });

    expect(await outbox(event.id)).toHaveLength(1);
    expect(await invitations(event.id)).toHaveLength(1);
  });

  it('the owner added as helper or manager is never invited', async () => {
    const [ownerAddress] = addresses(1) as [string];
    const owner = await createPerson(db, { email: ownerAddress });
    const event = await createEvent(db, { ownerId: owner.id, status: EVENT_STATUS.ONGOING });
    await createMembership(db, { eventId: event.id, personId: owner.id, isManager: true, isOwner: true });
    await addMembers(eventDeps(db), { eventId: event.id, addresses: [ownerAddress], role: MEMBER_ROLE.MANAGER });
    expect(await outbox(event.id)).toHaveLength(0);
    expect(await invitations(event.id)).toHaveLength(0);
  });

  it('the same person in another event is invited once per event', async () => {
    const one = await eventWithOwner();
    const two = await eventWithOwner();
    const [a] = addresses(1) as [string];
    await addMembers(eventDeps(db), { eventId: one.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    await addMembers(eventDeps(db), { eventId: two.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    expect(await outbox(one.id)).toHaveLength(1);
    expect(await outbox(two.id)).toHaveLength(1);
  });
});

describe('resendInvitation', () => {
  async function invited() {
    const event = await eventWithOwner();
    const [a] = addresses(1) as [string];
    const clock = { now: T0 };
    const deps = eventDeps(db, { clock: () => clock.now });
    const [entry] = await addMembers(deps, { eventId: event.id, addresses: [a], role: MEMBER_ROLE.HELPER });
    return { event, personId: entry!.personId, deps, clock };
  }

  it('creates a new outbox row and resets the invitation, once per minute', async () => {
    const { event, personId, deps, clock } = await invited();
    const [first] = await invitations(event.id);
    await db.update(eventInvitation).set({ state: 'failed' }).where(eq(eventInvitation.eventId, event.id));

    clock.now = new Date(T0.getTime() + 30_000);
    const error = await resendInvitation(deps, { eventId: event.id, personId }).catch(e => e);
    expect(error).toBeInstanceOf(InvitationRateLimitedError);
    expect((error as InvitationRateLimitedError).retryAt).toEqual(new Date(T0.getTime() + 60_000));
    expect(await outbox(event.id)).toHaveLength(1);

    clock.now = new Date(T0.getTime() + 60_000);
    await resendInvitation(deps, { eventId: event.id, personId });
    const [after] = await invitations(event.id);
    expect(after!.state).toBe('queued');
    expect(after!.outboxId).not.toBe(first!.outboxId);
    expect(await outbox(event.id)).toHaveLength(2);

    clock.now = new Date(T0.getTime() + 90_000);
    await expect(resendInvitation(deps, { eventId: event.id, personId })).rejects.toBeInstanceOf(InvitationRateLimitedError);
    clock.now = new Date(T0.getTime() + 120_000);
    await resendInvitation(deps, { eventId: event.id, personId });
    expect(await outbox(event.id)).toHaveLength(3);
  });

  it('refuses concept, archived, non-members and the owner', async () => {
    const concept = await eventWithOwner(EVENT_STATUS.CONCEPT);
    const member = await createMember(db, concept);
    await expect(resendInvitation(eventDeps(db), { eventId: concept.id, personId: member.id })).rejects.toBeInstanceOf(InvitationNotAllowedError);

    const archived = await eventWithOwner(EVENT_STATUS.ARCHIVED);
    const old = await createMember(db, archived);
    await expect(resendInvitation(eventDeps(db), { eventId: archived.id, personId: old.id })).rejects.toBeInstanceOf(EventArchivedError);

    const ongoing = await eventWithOwner();
    const stranger = await createPerson(db);
    await expect(resendInvitation(eventDeps(db), { eventId: ongoing.id, personId: stranger.id })).rejects.toBeInstanceOf(MemberNotFoundError);
    await expect(resendInvitation(eventDeps(db), { eventId: ongoing.id, personId: 'nope' })).rejects.toBeInstanceOf(MemberNotFoundError);
    expect(await outbox(ongoing.id)).toHaveLength(0);
  });
});

describe('recordInvitationResult', () => {
  it('sets sent or failed by the outbox row, unknown rows change nothing', async () => {
    const event = await eventWithOwner();
    const list = addresses(2);
    await addMembers(eventDeps(db), { eventId: event.id, addresses: list, role: MEMBER_ROLE.HELPER });
    const [first, second] = await invitations(event.id);
    await db.transaction(async (tx) => {
      await recordInvitationResult(tx, first!.outboxId!, { status: 'sent', provider: 'p' });
      await recordInvitationResult(tx, second!.outboxId!, { status: 'failed', error: 'x' });
      await recordInvitationResult(tx, randomUUID(), { status: 'sent', provider: 'p' });
    });
    const states = Object.fromEntries((await invitations(event.id)).map(i => [i.personId, i.state]));
    expect(states[first!.personId]).toBe('sent');
    expect(states[second!.personId]).toBe('failed');
  });
});
