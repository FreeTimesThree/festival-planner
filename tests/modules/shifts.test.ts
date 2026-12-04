import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { assignment, shift as shiftTable } from '../../server/database/schema';
import { createTestDb } from '../helpers/db';
import { createAssignment, createEvent, createMember, createShift as insertShift, createStation } from '../helpers/factories';
import { EVENT_STATUS } from '#shared/domain';
import { ValidationError } from '#shared/errors';
import { PHASE } from '#shared/time';
import { EventArchivedError } from '#modules/events';
import {
  createShift,
  deleteShift,
  listShifts,
  ShiftCapacityBelowAssignmentsError,
  ShiftChangeConflictError,
  ShiftHasAssignmentsError,
  ShiftNotFoundError,
  ShiftStationNotFoundError,
  updateShift,
} from '#modules/shifts';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const deps = () => ({ db });
const HOUR = 3_600_000;
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * HOUR);

async function setup() {
  const event = await createEvent(db);
  const st = await createStation(db, { eventId: event.id });
  return { event, st };
}

/** A person signed up for a fresh shift of the station at the given hour offsets. */
async function signedUp(eventRef: { id: string }, st: { id: string }, person: { id: string }, from: Date, hours: number, length = 1) {
  const s = await insertShift(db, { eventId: eventRef.id, stationId: st.id, startsAt: at(from, hours), endsAt: at(from, hours + length) });
  await createAssignment(db, { eventId: eventRef.id, shiftId: s.id, personId: person.id });
  return s;
}

describe('shifts', () => {
  it('creates, updates and lists shifts ordered by start, then station', async () => {
    const { event, st } = await setup();
    const st2 = await createStation(db, { eventId: event.id });
    const late = await createShift(deps(), { eventId: event.id, stationId: st.id, startsAt: at(event.startsAt, 5), endsAt: at(event.startsAt, 6).toISOString(), capacity: 3 });
    const early = await createShift(deps(), { eventId: event.id, stationId: st.id, startsAt: at(event.startsAt, 1).toISOString(), endsAt: at(event.startsAt, 2), capacity: 1 });
    expect(late).toMatchObject({ stationId: st.id, capacity: 3 });
    const moved = await updateShift(deps(), { eventId: event.id, shiftId: late.id, startsAt: at(event.startsAt, 4), capacity: 4 });
    expect(moved).toMatchObject({ startsAt: at(event.startsAt, 4), endsAt: late.endsAt, capacity: 4, stationId: st.id });
    // shifts of one station may overlap
    const overlapping = await createShift(deps(), { eventId: event.id, stationId: st.id, startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2), capacity: 1 });
    const sameStart = await createShift(deps(), { eventId: event.id, stationId: st2.id, startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2), capacity: 1 });
    const list = await listShifts(db, event.id);
    expect(new Set(list.slice(0, 3).map(s => s.id))).toEqual(new Set([early.id, overlapping.id, sameStart.id]));
    expect(list.map(s => s.id)).toHaveLength(4);
    expect(list[3]!.id).toBe(late.id);
    const starts = list.map(s => s.startsAt.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    // equal starts are ordered by station id
    const firstThree = list.slice(0, 3);
    expect(firstThree.map(s => s.stationId)).toEqual([...firstThree.map(s => s.stationId)].sort());
  });

  it('rejects invalid input with ValidationError', async () => {
    const { event, st } = await setup();
    const t = event.startsAt;
    const base = { eventId: event.id, stationId: st.id, startsAt: at(t, 2), endsAt: at(t, 3), capacity: 2 };
    await expect(createShift(deps(), { ...base, endsAt: at(t, 2) })).rejects.toBeInstanceOf(ValidationError);
    await expect(createShift(deps(), { ...base, endsAt: at(t, 1) })).rejects.toBeInstanceOf(ValidationError);
    await expect(createShift(deps(), { ...base, capacity: 0 })).rejects.toBeInstanceOf(ValidationError);
    await expect(createShift(deps(), { ...base, startsAt: '1999-12-31T23:00:00Z' })).rejects.toBeInstanceOf(ValidationError);
    await expect(createShift(deps(), { ...base, endsAt: '2101-01-01T00:00:01Z' })).rejects.toBeInstanceOf(ValidationError);
    const s = await createShift(deps(), base);
    // partial updates are validated against the stored values
    const err = await updateShift(deps(), { eventId: event.id, shiftId: s.id, endsAt: at(t, 2) }).catch(e => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.issues[0]).toMatchObject({ message: 'shift.endBeforeStart', path: ['endsAt'] });
    await expect(updateShift(deps(), { eventId: event.id, shiftId: s.id, startsAt: at(t, 4) })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateShift(deps(), { eventId: event.id, shiftId: s.id, capacity: 0 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses a station of another event', async () => {
    const { event } = await setup();
    const other = await setup();
    await expect(createShift(deps(), {
      eventId: event.id, stationId: other.st.id, startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2), capacity: 1,
    })).rejects.toBeInstanceOf(ShiftStationNotFoundError);
    await expect(createShift(deps(), {
      eventId: event.id, stationId: crypto.randomUUID(), startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2), capacity: 1,
    })).rejects.toBeInstanceOf(ShiftStationNotFoundError);
    expect(await listShifts(db, event.id)).toHaveLength(0);
  });

  it('accepts a shift from 22:00 to 02:00 next day', async () => {
    const { event, st } = await setup();
    // 2026-07-10 22:00 to 2026-07-11 02:00 Berlin (CEST)
    const s = await createShift(deps(), {
      eventId: event.id, stationId: st.id, startsAt: '2026-07-10T20:00:00Z', endsAt: '2026-07-11T00:00:00Z', capacity: 2,
    });
    expect(s.endsAt.getTime() - s.startsAt.getTime()).toBe(4 * HOUR);
    expect((await listShifts(db, event.id))[0]!.phase).toBe(PHASE.EVENT);
  });

  it('derives the phase: setup before, event inside, teardown after', async () => {
    const { event, st } = await setup();
    const mk = (a: Date, b: Date) => createShift(deps(), { eventId: event.id, stationId: st.id, startsAt: a, endsAt: b, capacity: 1 });
    const setupShift = await mk(at(event.startsAt, -3), at(event.startsAt, -2));
    const inside = await mk(at(event.startsAt, 1), at(event.startsAt, 2));
    const tear = await mk(at(event.endsAt, 1), at(event.endsAt, 2));
    const list = await listShifts(db, event.id);
    expect(list.map(s => [s.id, s.phase])).toEqual([[setupShift.id, PHASE.SETUP], [inside.id, PHASE.EVENT], [tear.id, PHASE.TEARDOWN]]);
  });

  it('lists the current assignment count', async () => {
    const { event, st } = await setup();
    const a = await createMember(db, event);
    const b = await createMember(db, event);
    const s = await signedUp(event, st, a, event.startsAt, 1);
    await createAssignment(db, { eventId: event.id, shiftId: s.id, personId: b.id });
    const empty = await insertShift(db, { eventId: event.id, stationId: st.id, startsAt: at(event.startsAt, 5), endsAt: at(event.startsAt, 6) });
    const list = await listShifts(db, event.id);
    expect(list.find(x => x.id === s.id)!.assignmentCount).toBe(2);
    expect(list.find(x => x.id === empty.id)!.assignmentCount).toBe(0);
  });

  it('capacity below the current assignments is refused, down to the count is accepted', async () => {
    const { event, st } = await setup();
    const a = await createMember(db, event);
    const b = await createMember(db, event);
    const s = await insertShift(db, { eventId: event.id, stationId: st.id, capacity: 3 });
    await createAssignment(db, { eventId: event.id, shiftId: s.id, personId: a.id });
    await createAssignment(db, { eventId: event.id, shiftId: s.id, personId: b.id });
    const err = await updateShift(deps(), { eventId: event.id, shiftId: s.id, capacity: 1 }).catch(e => e);
    expect(err).toBeInstanceOf(ShiftCapacityBelowAssignmentsError);
    expect(err.count).toBe(2);
    const [stored] = await db.select().from(shiftTable).where(eq(shiftTable.id, s.id));
    expect(stored!.capacity).toBe(3);
    expect((await updateShift(deps(), { eventId: event.id, shiftId: s.id, capacity: 2 })).capacity).toBe(2);
    expect((await updateShift(deps(), { eventId: event.id, shiftId: s.id, capacity: 10 })).capacity).toBe(10);
  });

  it('a time change creating an overlap throws ShiftChangeConflictError and changes nothing', async () => {
    const { event, st } = await setup();
    const st2 = await createStation(db, { eventId: event.id });
    const person = await createMember(db, event);
    const a = await signedUp(event, st2, person, event.startsAt, 1);
    const b = await signedUp(event, st, person, event.startsAt, 3);
    const err = await updateShift(deps(), { eventId: event.id, shiftId: b.id, startsAt: at(event.startsAt, 1.5), endsAt: at(event.startsAt, 3) }).catch(e => e);
    expect(err).toBeInstanceOf(ShiftChangeConflictError);
    expect(err.conflicts).toHaveLength(1);
    expect(err.conflicts[0].personId).toBe(person.id);
    expect(err.conflicts[0].conflict).toMatchObject({ shiftId: a.id, stationId: st2.id, startsAt: a.startsAt, endsAt: a.endsAt });
    const [stored] = await db.select().from(shiftTable).where(eq(shiftTable.id, b.id));
    expect(stored).toMatchObject({ startsAt: b.startsAt, endsAt: b.endsAt });

    // touching is no overlap; capacity changes never conflict
    const touching = await updateShift(deps(), { eventId: event.id, shiftId: b.id, startsAt: at(event.startsAt, 2), endsAt: at(event.startsAt, 3) });
    expect(touching.startsAt).toEqual(at(event.startsAt, 2));
    await updateShift(deps(), { eventId: event.id, shiftId: b.id, capacity: 5 });
  });

  it('deleteShift is rejected while assigned and works afterwards', async () => {
    const { event, st } = await setup();
    const person = await createMember(db, event);
    const s = await signedUp(event, st, person, event.startsAt, 1);
    const err = await deleteShift(deps(), { eventId: event.id, shiftId: s.id }).catch(e => e);
    expect(err).toBeInstanceOf(ShiftHasAssignmentsError);
    expect(err.count).toBe(1);
    await db.delete(assignment).where(eq(assignment.shiftId, s.id));
    await deleteShift(deps(), { eventId: event.id, shiftId: s.id });
    expect(await db.select().from(shiftTable).where(eq(shiftTable.id, s.id))).toHaveLength(0);
  });

  it('rejects shift or event mismatch as not found', async () => {
    const { event } = await setup();
    const other = await setup();
    const foreign = await insertShift(db, { eventId: other.event.id, stationId: other.st.id });
    await expect(updateShift(deps(), { eventId: event.id, shiftId: foreign.id, capacity: 5 })).rejects.toBeInstanceOf(ShiftNotFoundError);
    await expect(deleteShift(deps(), { eventId: event.id, shiftId: foreign.id })).rejects.toBeInstanceOf(ShiftNotFoundError);
    await expect(deleteShift(deps(), { eventId: event.id, shiftId: crypto.randomUUID() })).rejects.toBeInstanceOf(ShiftNotFoundError);
    expect(await db.select().from(shiftTable).where(eq(shiftTable.id, foreign.id))).toHaveLength(1);
  });

  it('every write on an archived event throws EventArchivedError', async () => {
    const event = await createEvent(db, { status: EVENT_STATUS.ARCHIVED });
    const st = await createStation(db, { eventId: event.id });
    const s = await insertShift(db, { eventId: event.id, stationId: st.id });
    await expect(createShift(deps(), { eventId: event.id, stationId: st.id, startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2), capacity: 1 })).rejects.toBeInstanceOf(EventArchivedError);
    await expect(updateShift(deps(), { eventId: event.id, shiftId: s.id, capacity: 5 })).rejects.toBeInstanceOf(EventArchivedError);
    await expect(deleteShift(deps(), { eventId: event.id, shiftId: s.id })).rejects.toBeInstanceOf(EventArchivedError);
    expect(await listShifts(db, event.id)).toHaveLength(1);
  });
});
