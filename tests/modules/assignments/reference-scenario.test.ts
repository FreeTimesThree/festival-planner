// Reference-size load test: 200 members sign up in parallel (pool of 20 connections) in the festival scenario.
// Afterwards the invariants are checked in the database. Pool: 20 per time-zone project (40 at most).
import { randomUUID } from 'node:crypto';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, assignmentLog, membership, person, shift, station } from '../../../server/database/schema';
import { buildFestivalScenario } from '../../../server/database/seed/festival-scenario';
import type { FestivalScenario } from '../../../server/database/seed/festival-scenario';
import { createPrng } from '../../../server/database/seed/prng';
import { createTestDb } from '../../helpers/db';
import { AlreadySignedUpError, OverlapError, ShiftFullError, signUp } from '#modules/assignments';
import { listShifts } from '#modules/shifts';

const POOL_SIZE = 8;
const MAX_DURATION_MS = 60_000;

let db: ReturnType<typeof createTestDb>;

beforeAll(async () => {
  db = createTestDb(POOL_SIZE);
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(() => db.$client.end());

const clock = () => new Date('2026-07-01T08:00:00Z');
const deps = () => ({ db, clock });

describe('reference festival scenario', () => {
  const emailTag = randomUUID();
  let scenario: FestivalScenario;

  beforeAll(async () => {
    scenario = await buildFestivalScenario(db, { emailTag });
  });

  it('builds the agreed size', async () => {
    const { eventId } = scenario;
    expect(await db.select().from(person).where(like(person.email, `%.${emailTag}@example.test`))).toHaveLength(200);
    expect(await db.select().from(membership).where(eq(membership.eventId, eventId))).toHaveLength(200);
    const shifts = await listShifts(db, eventId);
    expect(shifts).toHaveLength(502);
    expect(shifts.filter(s => s.phase === 'setup')).toHaveLength(8);
    expect(shifts.filter(s => s.phase === 'event')).toHaveLength(486);
    expect(shifts.filter(s => s.phase === 'teardown')).toHaveLength(8);
    expect(shifts.every(s => s.capacity >= 1 && s.capacity <= 4 && s.assignmentCount === 0)).toBe(true);
    const stations = await db.select().from(station).where(eq(station.eventId, eventId));
    expect(stations).toHaveLength(38);
    // no special station: the scenario has no floater
    expect(stations.every(s => s.name !== '')).toBe(true);
  });

  it('200 members sign up in parallel without breaking an invariant', { timeout: 120_000 }, async () => {
    const { eventId, persons, shifts, stations } = scenario;
    const rand = createPrng(20260710);
    const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;
    const eventShifts = shifts.filter(s => s.phase === 'event');
    const eventStationIds = new Set(stations.filter(s => s.phase === 'event').map(s => s.id));
    // skewed towards low indexes so that some popular shifts fill up
    const stationOrder = stations.filter(s => eventStationIds.has(s.id)).map(s => s.id);
    const byStation = new Map(stationOrder.map(id => [id, eventShifts.filter(s => s.stationId === id)]));

    // Plan all attempts up front from the seeded PRNG so the run is reproducible.
    const plans = persons.map((p) => {
      const attempts = Array.from({ length: 5 }, () => {
        const stationShifts = byStation.get(stationOrder[Math.floor(rand() ** 2 * stationOrder.length)]!)!;
        return { shiftId: pick(stationShifts).id };
      });
      // some attempts in any shift, also setup/teardown ones (and repeats -> AlreadySignedUp or Overlap)
      if (rand() < 0.5) {
        attempts.push({ shiftId: pick(eventShifts).id });
      }
      if (rand() < 0.2) {
        attempts.push({ shiftId: pick(shifts).id });
      }
      return { personId: p.id, attempts };
    });

    const acceptable = [ShiftFullError, OverlapError, AlreadySignedUpError];
    const unexpected: unknown[] = [];
    const succeeded: Array<{ personId: string, shiftId: string }> = [];
    const counts = new Map<string, number>();

    const started = performance.now();
    await Promise.all(plans.map(async ({ personId, attempts }) => {
      for (const attempt of attempts) {
        try {
          await signUp(deps(), { eventId, personId, ...attempt });
          succeeded.push({ personId, shiftId: attempt.shiftId });
        }
        catch (error) {
          const name = error instanceof Error ? error.constructor.name : String(error);
          counts.set(name, (counts.get(name) ?? 0) + 1);
          if (!acceptable.some(cls => error instanceof cls)) {
            unexpected.push(error);
          }
        }
      }
    }));
    const duration = performance.now() - started;
    console.info(`reference scenario: ${plans.reduce((n, p) => n + p.attempts.length, 0)} attempts, ${succeeded.length} succeeded, rejections ${JSON.stringify(Object.fromEntries(counts))}, ${Math.round(duration)} ms`);

    expect(unexpected).toEqual([]);
    expect(duration).toBeLessThan(MAX_DURATION_MS);

    // Invariants from the database.
    const rows = await db.select().from(assignment).where(eq(assignment.eventId, eventId));
    expect(rows).toHaveLength(succeeded.length);

    const capacity = new Map((await db.select().from(shift).where(eq(shift.eventId, eventId))).map(r => [r.id, r.capacity]));
    const perShift = new Map<string, number>();
    for (const r of rows) {
      perShift.set(r.shiftId, (perShift.get(r.shiftId) ?? 0) + 1);
    }
    for (const [shiftId, n] of perShift) {
      expect(n, `shift ${shiftId}`).toBeLessThanOrEqual(capacity.get(shiftId)!);
    }
    expect([...perShift].some(([id, n]) => n === capacity.get(id)), 'some shift is full').toBe(true);

    const overlaps = await db.execute(sql`
      SELECT a.person_id FROM assignment a
      JOIN assignment b ON a.person_id = b.person_id AND a.id < b.id
      JOIN shift sa ON sa.id = a.shift_id
      JOIN shift sb ON sb.id = b.shift_id
      WHERE a.event_id = ${eventId} AND sa.starts_at < sb.ends_at AND sb.starts_at < sa.ends_at`);
    expect(overlaps.rows).toHaveLength(0);

    const logs = await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId));
    expect(logs).toHaveLength(succeeded.length);
    expect(logs.every(l => l.action === 'signed_up')).toBe(true);
    const logKeys = new Set(logs.map(l => `${l.personId}|${l.shiftId}`));
    expect(logKeys.size).toBe(logs.length);
    for (const s of succeeded) {
      expect(logKeys.has(`${s.personId}|${s.shiftId}`)).toBe(true);
    }
  });

  it('the seeded variant keeps capacity and has no overlap per person', async () => {
    const seeded = await buildFestivalScenario(db, { emailTag: randomUUID(), withAssignments: true });
    expect(seeded.assignments).toBeGreaterThan(500);
    const rows = await db.select().from(assignment).where(eq(assignment.eventId, seeded.eventId));
    expect(rows).toHaveLength(seeded.assignments);
    const capacity = new Map(seeded.shifts.map(s => [s.id, s.capacity]));
    const perShift = new Map<string, number>();
    for (const r of rows) {
      perShift.set(r.shiftId, (perShift.get(r.shiftId) ?? 0) + 1);
    }
    expect([...perShift].every(([id, n]) => n <= capacity.get(id)!)).toBe(true);
    expect([...perShift].some(([id, n]) => n === capacity.get(id))).toBe(true); // full shifts
    expect(perShift.size).toBeLessThan(seeded.shifts.length); // and empty ones
    const overlaps = await db.execute(sql`
      SELECT a.person_id FROM assignment a
      JOIN assignment b ON a.person_id = b.person_id AND a.id < b.id
      JOIN shift sa ON sa.id = a.shift_id
      JOIN shift sb ON sb.id = b.shift_id
      WHERE a.event_id = ${seeded.eventId} AND sa.starts_at < sb.ends_at AND sb.starts_at < sa.ends_at`);
    expect(overlaps.rows).toHaveLength(0);
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, seeded.eventId))).toHaveLength(seeded.assignments);
  });
});
