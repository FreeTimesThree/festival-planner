// Shift changes (shifts module) versus sign-ups: the assignment paths read every touched shift FOR KEY SHARE
// and the person's other shifts FOR KEY SHARE; `updateShift`/`deleteShift` lock the shift FOR UPDATE. So
// whichever comes second waits and then sees the committed state of the other.
// Real connections; a manual transaction holds a lock while the other call is started and checked as pending.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, shift as shiftTable } from '../../../server/database/schema';
import { createTestDb, type TestTx } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import { OverlapError, ShiftNotFoundError, ShiftStartedError, signUp } from '#modules/assignments';
import {
  deleteShift,
  ShiftCapacityBelowAssignmentsError,
  ShiftChangeConflictError,
  ShiftHasAssignmentsError,
  updateShift,
} from '#modules/shifts';

const POOL_SIZE = 8;
const ROUNDS = 20;

let db: ReturnType<typeof createTestDb>;

beforeAll(async () => {
  db = createTestDb(POOL_SIZE);
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(() => db.$client.end());

const clock = () => new Date('2026-07-01T08:00:00Z');
const deps = () => ({ db, clock });
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: not finished within ${ms} ms (deadlock?)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Tracks whether a promise has settled, without awaiting it. */
function track<T>(promise: Promise<T>) {
  const state = { settled: false };
  void promise.then(() => undefined, () => undefined).then(() => {
    state.settled = true;
  });
  return { state, promise };
}

/** Person P holds shift A (10:00-12:00); shift B (14:00-16:00, capacity 10) at the same station. */
async function setup() {
  const event = await createEvent(db);
  const station = await createStation(db, { eventId: event.id });
  const shiftA = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity: 10 });
  const shiftB = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('14:00'), endsAt: utc('16:00'), capacity: 10 });
  const p = await createMember(db, event);
  await createAssignment(db, { eventId: event.id, shiftId: shiftA.id, personId: p.id });
  const signUpB = (personId = p.id) => signUp(deps(), { eventId: event.id, shiftId: shiftB.id, personId });
  // B moves onto A (11:00-13:00), or A moves onto B (13:00-15:00)
  const moveB = () => updateShift({ db }, { eventId: event.id, shiftId: shiftB.id, startsAt: utc('11:00'), endsAt: utc('13:00') });
  const moveA = () => updateShift({ db }, { eventId: event.id, shiftId: shiftA.id, startsAt: utc('13:00'), endsAt: utc('15:00') });
  /** What signUp(B) for P does up to just before the commit, in its lock order. */
  const signUpBUntilCommit = async (tx: TestTx) => {
    await tx.execute(sql`select id from shift where id = ${shiftB.id} for key share`);
    await tx.execute(sql`select id from person where id = ${p.id} for update`);
    await tx.execute(sql`select id from shift where id = ${shiftB.id} for no key update`);
    await tx.execute(sql`select s.id from assignment a join shift s on s.id = a.shift_id where a.person_id = ${p.id} for key share of s`);
    await tx.insert(assignment).values({ eventId: event.id, shiftId: shiftB.id, personId: p.id });
  };
  return { event, station, shiftA, shiftB, p, signUpB, moveA, moveB, signUpBUntilCommit };
}

const personRows = (personId: string) => db.select().from(assignment).where(eq(assignment.personId, personId));

describe('time change of the target shift versus sign-up', () => {
  it('a sign-up waits for a shift move in flight and then sees the overlap', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from shift where id = ${s.shiftB.id} for update`);
      await tx.update(shiftTable).set({ startsAt: utc('11:00'), endsAt: utc('13:00') }).where(eq(shiftTable.id, s.shiftB.id));
      pending = track(s.signUpB());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'signUp') as OverlapError;
    expect(err).toBeInstanceOf(OverlapError);
    expect(err.conflict.shiftId).toBe(s.shiftA.id);
    expect(await personRows(s.p.id)).toHaveLength(1);
  });

  it('a shift move waits for a sign-up in flight and then rejects with the conflict', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await s.signUpBUntilCommit(tx);
      pending = track(s.moveB());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'updateShift') as ShiftChangeConflictError;
    expect(err).toBeInstanceOf(ShiftChangeConflictError);
    expect(err.conflicts).toEqual([expect.objectContaining({ personId: s.p.id, conflict: expect.objectContaining({ shiftId: s.shiftA.id }) })]);
    const [b] = await db.select().from(shiftTable).where(eq(shiftTable.id, s.shiftB.id));
    expect([b!.startsAt, b!.endsAt]).toEqual([utc('14:00'), utc('16:00')]);
  });

  it('a shift start moved into the past makes the waiting sign-up fail with ShiftStartedError', async () => {
    const s = await setup();
    // the clock is 2026-07-01; B starts 07-10 14:00, so move the start before the clock
    const past = new Date('2026-06-30T10:00:00Z');
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from shift where id = ${s.shiftB.id} for update`);
      await tx.update(shiftTable).set({ startsAt: past }).where(eq(shiftTable.id, s.shiftB.id));
      pending = track(s.signUpB());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    await expect(withTimeout(pending.promise, 5_000, 'signUp')).rejects.toBeInstanceOf(ShiftStartedError);
    expect(await personRows(s.p.id)).toHaveLength(1);
  });

  it('lowering the capacity waits for a sign-up in flight and then counts it', async () => {
    const s = await setup();
    const other = await createMember(db, s.event);
    await createAssignment(db, { eventId: s.event.id, shiftId: s.shiftB.id, personId: other.id });
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await s.signUpBUntilCommit(tx);
      pending = track(updateShift({ db }, { eventId: s.event.id, shiftId: s.shiftB.id, capacity: 1 }));
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    await expect(withTimeout(pending.promise, 5_000, 'updateShift')).rejects.toMatchObject({ count: 2, capacity: 1 });
    await expect(pending.promise).rejects.toBeInstanceOf(ShiftCapacityBelowAssignmentsError);
  });
});

describe('deleting the target shift versus sign-up', () => {
  it('deleteShift with a sign-up in flight ends in ShiftHasAssignmentsError, no dangling assignment', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await s.signUpBUntilCommit(tx);
      pending = track(deleteShift({ db }, { eventId: s.event.id, shiftId: s.shiftB.id }));
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    await expect(withTimeout(pending.promise, 5_000, 'deleteShift')).rejects.toBeInstanceOf(ShiftHasAssignmentsError);
    expect(await db.select().from(assignment).where(eq(assignment.shiftId, s.shiftB.id))).toHaveLength(1);
  });

  it('a sign-up waiting for deleteShift ends in ShiftNotFoundError', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from shift where id = ${s.shiftB.id} for update`);
      await tx.execute(sql`delete from shift where id = ${s.shiftB.id}`);
      pending = track(s.signUpB());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    await expect(withTimeout(pending.promise, 5_000, 'signUp')).rejects.toBeInstanceOf(ShiftNotFoundError);
  });
});

describe('time change of a shift the person already holds versus sign-up', () => {
  it('a sign-up waits for a move of the held shift in flight and then sees the overlap', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from shift where id = ${s.shiftA.id} for update`);
      await tx.update(shiftTable).set({ startsAt: utc('13:00'), endsAt: utc('15:00') }).where(eq(shiftTable.id, s.shiftA.id));
      pending = track(s.signUpB());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'signUp') as OverlapError;
    expect(err).toBeInstanceOf(OverlapError);
    expect(err.conflict).toMatchObject({ shiftId: s.shiftA.id, startsAt: utc('13:00') });
  });

  it('a move of the held shift waits for a sign-up in flight and then rejects with the conflict', async () => {
    const s = await setup();
    let pending!: ReturnType<typeof track>;
    await db.transaction(async (tx) => {
      await s.signUpBUntilCommit(tx);
      pending = track(s.moveA());
      await sleep(300);
      expect(pending.state.settled).toBe(false);
    });
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'updateShift') as ShiftChangeConflictError;
    expect(err).toBeInstanceOf(ShiftChangeConflictError);
    expect(err.conflicts).toEqual([expect.objectContaining({ personId: s.p.id, conflict: expect.objectContaining({ shiftId: s.shiftB.id }) })]);
  });
});

describe('stress', () => {
  it('sign-ups and moves of both shifts in parallel never leave overlapping assignments and never deadlock', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await setup();
      const others = await Promise.all(Array.from({ length: 4 }, () => createMember(db, s.event)));
      for (const o of others.slice(0, 2)) {
        await createAssignment(db, { eventId: s.event.id, shiftId: s.shiftA.id, personId: o.id });
      }
      const results = await withTimeout(Promise.allSettled([
        ...[s.p, ...others].map(person => s.signUpB(person.id)),
        s.moveB(),
        s.moveA(),
      ]), 5_000, `round ${round}`);
      for (const r of results) {
        if (r.status === 'rejected') {
          expect([OverlapError, ShiftChangeConflictError].some(c => r.reason instanceof c), `round ${round}: ${String(r.reason)}`).toBe(true);
        }
      }
      const overlaps = await db.execute(sql`
        select count(*)::int as n
        from assignment a1
        join assignment a2 on a1.person_id = a2.person_id and a1.id < a2.id
        join shift s1 on s1.id = a1.shift_id
        join shift s2 on s2.id = a2.shift_id
        where a1.event_id = ${s.event.id} and s1.starts_at < s2.ends_at and s2.starts_at < s1.ends_at`);
      expect(overlaps.rows[0]!.n, `round ${round}`).toBe(0);
    }
  });
});
