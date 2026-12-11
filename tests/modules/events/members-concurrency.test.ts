// Parallel member changes of one event end in a valid state.
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, membership, person } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { eventDeps } from '../../helpers/event-deps';
import { createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import { MEMBER_ROLE } from '#shared/domain';
import { NotMemberError, signUp } from '#modules/assignments';
import { addMembers, removeMember, setMemberRole } from '#modules/events';
import { loadEventForUpdate } from '#modules/events/event';

const POOL_SIZE = 6;
const ROUNDS = 15;
let db: ReturnType<typeof createTestDb>;

beforeAll(async () => {
  db = createTestDb(POOL_SIZE);
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(() => db.$client.end());

const deps = () => eventDeps(db);
const clock = () => new Date('2026-07-01T08:00:00Z');

const membershipOf = (eventId: string, personId: string) =>
  db.select().from(membership).where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)));

describe('concurrent member changes', () => {
  it('two parallel adds of the same address give one person and one membership', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db);
      const address = `${randomUUID()}@example.test`;
      const results = await Promise.all([
        addMembers(deps(), { eventId: event.id, addresses: [address], role: MEMBER_ROLE.HELPER }),
        addMembers(deps(), { eventId: event.id, addresses: [address.toUpperCase()], role: MEMBER_ROLE.HELPER }),
      ]);
      expect(results.map(r => r[0]!.result).sort(), `round ${round}`).toEqual(['added', 'already_member']);
      const people = await db.select().from(person).where(eq(person.email, address));
      expect(people, `round ${round}`).toHaveLength(1);
      expect(await membershipOf(event.id, people[0]!.id), `round ${round}`).toHaveLength(1);
    }
  });

  it('a parallel add as manager and a role withdrawal end in one of the two serial outcomes', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db);
      const helper = await createMember(db, event);
      const [added, withdrawn] = await Promise.all([
        addMembers(deps(), { eventId: event.id, addresses: [helper.email], role: MEMBER_ROLE.MANAGER }),
        setMemberRole(deps(), { eventId: event.id, personId: helper.id, role: MEMBER_ROLE.HELPER }),
      ]);
      const rows = await membershipOf(event.id, helper.id);
      expect(rows, `round ${round}`).toHaveLength(1);
      // either order sees a helper when adding (promoted) and returns helper flags from the withdrawal;
      // add first ends as helper, withdrawal first ends as manager
      expect(added[0]!.result, `round ${round}`).toBe('promoted');
      expect(withdrawn, `round ${round}`).toEqual({ isManager: false, isOwner: false });
      expect([true, false], `round ${round}`).toContain(rows[0]!.isManager);
      expect(rows[0]!.isOwner, `round ${round}`).toBe(false);
    }
  });

  it('a parallel sign-up of the helper and the removal leave no sign-up of a non-member', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db);
      const station = await createStation(db, { eventId: event.id });
      const shift = await createShift(db, { eventId: event.id, stationId: station.id });
      const manager = await createMember(db, event, { isManager: true });
      const helper = await createMember(db, event);

      const [signed, removed] = await Promise.allSettled([
        signUp({ db, clock }, { eventId: event.id, shiftId: shift.id, personId: helper.id }),
        removeMember(deps(), { eventId: event.id, personId: helper.id, actorId: manager.id }),
      ]);
      expect(removed.status, `round ${round}`).toBe('fulfilled');
      if (signed.status === 'rejected') {
        expect(signed.reason, `round ${round}`).toBeInstanceOf(NotMemberError);
      }
      expect(await membershipOf(event.id, helper.id), `round ${round}`).toHaveLength(0);
      expect(await db.select().from(assignment).where(eq(assignment.personId, helper.id)), `round ${round}`).toHaveLength(0);
    }
  });

  // removeMember locks the event row FOR UPDATE and then asks for the person lock; a sign-up that already holds the
  // person lock and then needs the event row (log insert, foreign key) used to deadlock with it (Postgres 40P01).
  it('a sign-up waits for the event row before it takes the person lock', { timeout: 30_000 }, async () => {
    const event = await createEvent(db);
    const station = await createStation(db, { eventId: event.id });
    const shift = await createShift(db, { eventId: event.id, stationId: station.id });
    const helper = await createMember(db, event);
    let signed: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      await loadEventForUpdate(tx, event.id);
      signed = signUp({ db, clock }, { eventId: event.id, shiftId: shift.id, personId: helper.id });
      signed.catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 300));
      // the sign-up must not hold the person lock yet, or this request would wait for it (and it for us)
      await tx.select({ id: person.id }).from(person).where(eq(person.id, helper.id)).for('update');
    });
    await expect(signed).resolves.toBeDefined();
    expect(await db.select().from(assignment).where(eq(assignment.personId, helper.id))).toHaveLength(1);
  });
});
