// Two managers fill the last free place with two different people at the same time.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import { assignPerson, ShiftFullError } from '#modules/assignments';

const POOL_SIZE = 6;
const ROUNDS = 20;
let db: ReturnType<typeof createTestDb>;

beforeAll(async () => {
  db = createTestDb(POOL_SIZE);
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(() => db.$client.end());

const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);
const deps = () => ({ db, clock: () => utc('11:00') });

describe('concurrent manager assignments', () => {
  it('two managers, two people, one free place: exactly one succeeds, the other gets ShiftFullError', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db);
      const station = await createStation(db, { eventId: event.id });
      const shift = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity: 1 });
      const [m1, m2] = [await createMember(db, event, { isManager: true }), await createMember(db, event, { isManager: true })];
      const [p1, p2] = [await createMember(db, event), await createMember(db, event)];

      const results = await Promise.allSettled([
        assignPerson(deps(), { eventId: event.id, shiftId: shift.id, personId: p1.id, actorId: m1.id }),
        assignPerson(deps(), { eventId: event.id, shiftId: shift.id, personId: p2.id, actorId: m2.id }),
      ]);
      expect(results.filter(r => r.status === 'fulfilled'), `round ${round}`).toHaveLength(1);
      const rejected = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
      expect(rejected[0], `round ${round}`).toBeInstanceOf(ShiftFullError);
      expect(rejected[0], `round ${round}`).toMatchObject({ capacity: 1, current: 1 });
      expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id)), `round ${round}`).toHaveLength(1);
    }
  });

  it('a manager assigns a person to two overlapping shifts at once: exactly one succeeds', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db);
      const station = await createStation(db, { eventId: event.id });
      const a = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity: 3 });
      const b = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('11:00'), endsAt: utc('13:00'), capacity: 3 });
      const manager = await createMember(db, event, { isManager: true });
      const person = await createMember(db, event);
      const results = await Promise.allSettled([a, b].map(s =>
        assignPerson(deps(), { eventId: event.id, shiftId: s.id, personId: person.id, actorId: manager.id })));
      expect(results.filter(r => r.status === 'fulfilled'), `round ${round}`).toHaveLength(1);
      expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id)), `round ${round}`).toHaveLength(1);
    }
  });
});
