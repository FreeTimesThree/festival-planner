// Own file because vi.mock applies to the whole file: insertAssignment is wrapped so that a single
// call can be made to fail after the locks were taken.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assignment, assignmentLog } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import * as outbound from '#modules/assignments/outbound';
import { signUp } from '#modules/assignments';

vi.mock('#modules/assignments/outbound', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#modules/assignments/outbound')>();
  return { ...actual, insertAssignment: vi.fn(actual.insertAssignment) };
});

let db: ReturnType<typeof createTestDb>;
let other: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
  other = createTestDb();
});
afterAll(async () => {
  await db.$client.end();
  await other.$client.end();
});

const clock = () => new Date('2026-07-01T08:00:00Z');

/** Tries to lock a row from another connection without waiting; returns the PG error code or 'free'. */
async function probe(query: ReturnType<typeof sql>): Promise<string> {
  try {
    await other.execute(query);
    return 'free';
  }
  catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code ?? String(error);
  }
}

describe('transaction behaviour', () => {
  it('a failure after the locks rolls back: no assignment, no log, locks released', async () => {
    const event = await createEvent(db);
    const station = await createStation(db, { eventId: event.id });
    const shift = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: new Date('2026-07-10T10:00:00Z'), capacity: 1 });
    const person = await createMember(db, event);
    const input = { eventId: event.id, shiftId: shift.id, personId: person.id };
    const personLock = sql`SELECT id FROM person WHERE id = ${person.id} FOR UPDATE NOWAIT`;
    const shiftLock = sql`SELECT id FROM shift WHERE id = ${shift.id} FOR NO KEY UPDATE NOWAIT`;

    const locksSeen: string[] = [];
    vi.mocked(outbound.insertAssignment).mockImplementationOnce(async () => {
      // Person and shift locks are held by the service transaction at this point.
      locksSeen.push(await probe(personLock), await probe(shiftLock));
      throw new Error('injected failure');
    });

    await expect(signUp({ db, clock }, input)).rejects.toThrow('injected failure');
    expect(locksSeen).toEqual(['55P03', '55P03']); // lock_not_available

    expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id))).toHaveLength(0);
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, event.id))).toHaveLength(0);

    // Locks are released: free for another connection, and a following sign-up succeeds (capacity 1 still free).
    expect(await probe(personLock)).toBe('free');
    expect(await probe(shiftLock)).toBe('free');
    const result = await signUp({ db: other, clock }, input);
    expect(result.assignment).toMatchObject({ personId: person.id, shiftId: shift.id });
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, event.id))).toHaveLength(1);
  });
});
