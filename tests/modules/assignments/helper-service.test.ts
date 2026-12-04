import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, assignmentLog } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createPerson, createShift, createStation } from '../../helpers/factories';
import { ASSIGNMENT_ACTION, EVENT_STATUS } from '#shared/domain';
import {
  AlreadySignedUpError,
  changeShift,
  EventNotOngoingError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  ShiftFullError,
  ShiftNotFoundError,
  ShiftStartedError,
  signUp,
  withdraw,
} from '#modules/assignments';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

// Event window from the factories: 2026-07-09T22:00Z to 2026-07-13T22:00Z. The clock is well before.
const BEFORE = new Date('2026-07-01T08:00:00Z');
const deps = (now: Date = BEFORE) => ({ db, clock: () => now });
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);

/** An event with station "Bar" and a 10:00-12:00 shift there. */
async function eventWithShift(capacity = 2) {
  const event = await createEvent(db);
  const bar = await createStation(db, { eventId: event.id, name: 'Bar' });
  const shift = await createShift(db, { eventId: event.id, stationId: bar.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity });
  const addShift = async (from: string, to: string, opts: { stationId?: string, capacity?: number } = {}) =>
    createShift(db, { eventId: event.id, stationId: opts.stationId ?? bar.id, startsAt: utc(from), endsAt: utc(to), capacity: opts.capacity ?? 5 });
  return { event, bar, shift, addShift };
}

const countIn = async (shiftId: string) => (await db.select().from(assignment).where(eq(assignment.shiftId, shiftId))).length;
const logsOf = (eventId: string) => db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId));
const assignmentsOf = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId));

describe('signUp', () => {
  it('capacity is a hard maximum: the third sign-up on capacity 2 throws ShiftFullError, the shift keeps 2', async () => {
    const { event, shift } = await eventWithShift(2);
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)];
    const input = { eventId: event.id, shiftId: shift.id };

    const first = await signUp(deps(), { ...input, personId: a.id });
    expect(first.assignment).toMatchObject({ personId: a.id, shiftId: shift.id });
    expect(first.changes).toEqual([{ shiftId: shift.id, capacity: 2, countAfter: 1 }]);
    const second = await signUp(deps(), { ...input, personId: b.id });
    expect(second.changes).toEqual([{ shiftId: shift.id, capacity: 2, countAfter: 2 }]);

    const err = await signUp(deps(), { ...input, personId: c.id }).catch(e => e);
    expect(err).toBeInstanceOf(ShiftFullError);
    expect(err).toMatchObject({ capacity: 2, current: 2 });
    expect(await countIn(shift.id)).toBe(2);
  });

  it('an overlapping shift is rejected naming the held shift (station, time); a touching shift succeeds', async () => {
    const { event, bar, shift: held, addShift } = await eventWithShift();
    const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' });
    const overlapping = await addShift('11:00', '13:00', { stationId: kasse.id });
    const touching = await addShift('12:00', '14:00', { stationId: kasse.id });
    const person = await createMember(db, event);

    await signUp(deps(), { eventId: event.id, shiftId: held.id, personId: person.id });
    const err = await signUp(deps(), { eventId: event.id, shiftId: overlapping.id, personId: person.id }).catch(e => e);
    expect(err).toBeInstanceOf(OverlapError);
    expect(err.conflict).toEqual({
      shiftId: held.id,
      stationId: bar.id,
      stationName: 'Bar',
      startsAt: utc('10:00'),
      endsAt: utc('12:00'),
    });

    await expect(signUp(deps(), { eventId: event.id, shiftId: touching.id, personId: person.id }))
      .resolves.toMatchObject({ assignment: { shiftId: touching.id } });
    expect(await assignmentsOf(event.id)).toHaveLength(2);
  });

  it('overlapping shifts of the same station are also rejected', async () => {
    const { event, shift, addShift } = await eventWithShift();
    const parallel = await addShift('10:00', '12:00');
    const person = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id });
    await expect(signUp(deps(), { eventId: event.id, shiftId: parallel.id, personId: person.id }))
      .rejects.toBeInstanceOf(OverlapError);
  });

  it('signing up twice for the same shift throws AlreadySignedUpError', async () => {
    const { event, shift } = await eventWithShift(5);
    const person = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id });

    await expect(signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id }))
      .rejects.toMatchObject({ code: 'already_signed_up', shiftId: shift.id });
    expect(await countIn(shift.id)).toBe(1);
  });

  it('an unknown shift, or one of another event, throws ShiftNotFoundError on every path', async () => {
    const { event, shift } = await eventWithShift();
    const other = await eventWithShift();
    const person = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id });
    const base = { eventId: event.id, personId: person.id };

    await expect(signUp(deps(), { ...base, shiftId: randomUUID() })).rejects.toBeInstanceOf(ShiftNotFoundError);
    await expect(signUp(deps(), { ...base, shiftId: other.shift.id })).rejects.toBeInstanceOf(ShiftNotFoundError);
    await expect(changeShift(deps(), { ...base, fromShiftId: shift.id, toShiftId: other.shift.id }))
      .rejects.toBeInstanceOf(ShiftNotFoundError);
    await expect(withdraw(deps(), { ...base, shiftId: other.shift.id })).rejects.toBeInstanceOf(ShiftNotFoundError);
  });
});

describe('changeShift', () => {
  it('moves to another shift: both counts change, one log row with both shifts and stations', async () => {
    const { event, bar, shift: from } = await eventWithShift(2);
    const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' });
    // same time at another station: overlaps the shift being left, which does not count
    const to = await createShift(db, { eventId: event.id, stationId: kasse.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity: 1 });
    const person = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: from.id, personId: person.id });

    const result = await changeShift(deps(), { eventId: event.id, fromShiftId: from.id, toShiftId: to.id, personId: person.id });
    expect(result.assignment).toMatchObject({ shiftId: to.id, personId: person.id });
    expect(await countIn(from.id)).toBe(0);
    expect(await countIn(to.id)).toBe(1);
    expect(result.changes).toHaveLength(2);
    expect(Object.fromEntries(result.changes.map(c => [c.shiftId, c.countAfter]))).toEqual({ [from.id]: 0, [to.id]: 1 });

    const changed = (await logsOf(event.id)).filter(l => l.action === ASSIGNMENT_ACTION.STATION_CHANGED);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      shiftId: to.id,
      previousShiftId: from.id,
      personId: person.id,
      stationId: kasse.id,
      previousStationId: bar.id,
      authorId: person.id,
    });
  });

  it('the target must not overlap another held shift', async () => {
    const { event, shift: from, addShift } = await eventWithShift();
    const other = await addShift('14:00', '16:00');
    const target = await addShift('15:00', '17:00');
    const person = await createMember(db, event);
    await createAssignment(db, { eventId: event.id, shiftId: from.id, personId: person.id });
    await createAssignment(db, { eventId: event.id, shiftId: other.id, personId: person.id });

    const err = await changeShift(deps(), { eventId: event.id, fromShiftId: from.id, toShiftId: target.id, personId: person.id }).catch(e => e);
    expect(err).toBeInstanceOf(OverlapError);
    expect(err.conflict.shiftId).toBe(other.id);
    expect(await countIn(from.id)).toBe(1);
  });

  it('into a full shift ShiftFullError; without sign-up NotSignedUpError; to a held or the same shift AlreadySignedUpError', async () => {
    const { event, shift: full, addShift } = await eventWithShift(1);
    const free = await addShift('10:00', '12:00');
    const later = await addShift('14:00', '16:00');
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)];
    await createAssignment(db, { eventId: event.id, shiftId: full.id, personId: a.id });
    await createAssignment(db, { eventId: event.id, shiftId: free.id, personId: b.id });
    await createAssignment(db, { eventId: event.id, shiftId: later.id, personId: b.id });
    const move = (personId: string, fromShiftId: string, toShiftId: string) =>
      changeShift(deps(), { eventId: event.id, fromShiftId, toShiftId, personId });

    await expect(move(b.id, free.id, full.id)).rejects.toBeInstanceOf(ShiftFullError);
    await expect(move(c.id, free.id, later.id)).rejects.toBeInstanceOf(NotSignedUpError);
    await expect(move(b.id, free.id, later.id)).rejects.toBeInstanceOf(AlreadySignedUpError);
    await expect(move(b.id, free.id, free.id)).rejects.toBeInstanceOf(AlreadySignedUpError);
    expect([await countIn(full.id), await countIn(free.id), await countIn(later.id)]).toEqual([1, 1, 1]);
  });
});

describe('withdraw', () => {
  it('deletes the assignment and logs the withdrawal with the shift and its station', async () => {
    const { event, bar, shift } = await eventWithShift(1);
    const person = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id });

    const result = await withdraw(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id });
    expect(result.assignment).toMatchObject({ personId: person.id, shiftId: shift.id });
    expect(result.changes).toEqual([{ shiftId: shift.id, capacity: 1, countAfter: 0 }]);
    expect(await assignmentsOf(event.id)).toHaveLength(0);

    const logs = await logsOf(event.id);
    expect(logs.map(l => l.action).sort()).toEqual([ASSIGNMENT_ACTION.SIGNED_UP, ASSIGNMENT_ACTION.WITHDRAWN].sort());
    expect(logs.find(l => l.action === ASSIGNMENT_ACTION.WITHDRAWN)).toMatchObject({
      personId: person.id,
      shiftId: shift.id,
      previousShiftId: null,
      stationId: null,
      previousStationId: bar.id,
      authorId: person.id,
    });
  });

  it('without sign-up throws NotSignedUpError', async () => {
    const { event, shift } = await eventWithShift();
    const person = await createMember(db, event);
    await expect(withdraw(deps(), { eventId: event.id, shiftId: shift.id, personId: person.id }))
      .rejects.toBeInstanceOf(NotSignedUpError);
  });
});

describe('shift start (helper rule)', () => {
  it.each([
    ['after the start', utc('10:30')],
    ['exactly at the start', utc('10:00')],
  ])('%s: signUp, withdraw and moving into or out of the shift throw ShiftStartedError', async (_label, now) => {
    const { event, shift, addShift } = await eventWithShift(5);
    const later = await addShift('14:00', '16:00');
    const signedUp = await createMember(db, event);
    const fresh = await createMember(db, event);
    const elsewhere = await createMember(db, event);
    await signUp(deps(), { eventId: event.id, shiftId: shift.id, personId: signedUp.id });
    await signUp(deps(), { eventId: event.id, shiftId: later.id, personId: elsewhere.id });
    const late = deps(now);

    await expect(signUp(late, { eventId: event.id, shiftId: shift.id, personId: fresh.id }))
      .rejects.toBeInstanceOf(ShiftStartedError);
    await expect(changeShift(late, { eventId: event.id, fromShiftId: shift.id, toShiftId: later.id, personId: signedUp.id }))
      .rejects.toBeInstanceOf(ShiftStartedError);
    await expect(changeShift(late, { eventId: event.id, fromShiftId: later.id, toShiftId: shift.id, personId: elsewhere.id }))
      .rejects.toBeInstanceOf(ShiftStartedError);
    await expect(withdraw(late, { eventId: event.id, shiftId: shift.id, personId: signedUp.id }))
      .rejects.toBeInstanceOf(ShiftStartedError);
    expect(await countIn(shift.id)).toBe(1);
    expect(await countIn(later.id)).toBe(1);
  });

  it('one millisecond before the start still succeeds', async () => {
    const { event, shift } = await eventWithShift();
    const person = await createMember(db, event);
    await expect(signUp(deps(new Date(utc('10:00').getTime() - 1)), { eventId: event.id, shiftId: shift.id, personId: person.id }))
      .resolves.toBeDefined();
  });
});

describe('event status and membership', () => {
  it.each([EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED])('event in %s: all three throw EventNotOngoingError', async (status) => {
    const event = await createEvent(db, { status });
    const station = await createStation(db, { eventId: event.id });
    const shift = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00') });
    const later = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('14:00'), endsAt: utc('16:00') });
    const person = await createMember(db, event);
    const input = { eventId: event.id, shiftId: shift.id, personId: person.id };

    await expect(signUp(deps(), input)).rejects.toMatchObject({ code: 'event_not_ongoing', status });
    await expect(changeShift(deps(), { ...input, fromShiftId: shift.id, toShiftId: later.id })).rejects.toBeInstanceOf(EventNotOngoingError);
    await expect(withdraw(deps(), input)).rejects.toBeInstanceOf(EventNotOngoingError);
  });

  it('a person without membership throws NotMemberError (also a member of another event)', async () => {
    const { event, shift, addShift } = await eventWithShift();
    const later = await addShift('14:00', '16:00');
    const stranger = await createPerson(db);
    const foreignMember = await createMember(db, await createEvent(db));
    for (const personId of [stranger.id, foreignMember.id]) {
      const input = { eventId: event.id, shiftId: shift.id, personId };
      await expect(signUp(deps(), input)).rejects.toBeInstanceOf(NotMemberError);
      await expect(changeShift(deps(), { ...input, fromShiftId: shift.id, toShiftId: later.id })).rejects.toBeInstanceOf(NotMemberError);
      await expect(withdraw(deps(), input)).rejects.toBeInstanceOf(NotMemberError);
    }
  });
});

describe('logging', () => {
  it('each successful operation writes exactly one log row', async () => {
    const { event, shift, addShift } = await eventWithShift(3);
    const later = await addShift('14:00', '16:00');
    const person = await createMember(db, event);
    const base = { eventId: event.id, personId: person.id };

    await signUp(deps(), { ...base, shiftId: shift.id });
    expect(await logsOf(event.id)).toHaveLength(1);
    await changeShift(deps(), { ...base, fromShiftId: shift.id, toShiftId: later.id });
    expect(await logsOf(event.id)).toHaveLength(2);
    await withdraw(deps(), { ...base, shiftId: later.id });
    const logs = await logsOf(event.id);
    expect(logs).toHaveLength(3);
    expect(logs.map(l => l.action).sort()).toEqual([
      ASSIGNMENT_ACTION.SIGNED_UP,
      ASSIGNMENT_ACTION.STATION_CHANGED,
      ASSIGNMENT_ACTION.WITHDRAWN,
    ].sort());
  });

  it('rejected operations write nothing', async () => {
    const { event, shift, addShift } = await eventWithShift(1);
    const other = await addShift('10:00', '12:00', { capacity: 1 });
    const overlapping = await addShift('11:00', '13:00');
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)];
    // Set up directly (no log rows): a in the full shift, b in the other one, c in the overlapping shift.
    await createAssignment(db, { eventId: event.id, shiftId: shift.id, personId: a.id });
    await createAssignment(db, { eventId: event.id, shiftId: other.id, personId: b.id });
    await createAssignment(db, { eventId: event.id, shiftId: overlapping.id, personId: c.id });
    const stranger = await createPerson(db);
    const base = { eventId: event.id };

    const attempts = [
      signUp(deps(), { ...base, shiftId: shift.id, personId: a.id }), // already signed up
      changeShift(deps(), { ...base, fromShiftId: other.id, toShiftId: shift.id, personId: b.id }), // full
      signUp(deps(), { ...base, shiftId: other.id, personId: c.id }), // overlap (and full)
      withdraw(deps(), { ...base, shiftId: shift.id, personId: c.id }), // not signed up
      signUp(deps(), { ...base, shiftId: shift.id, personId: stranger.id }), // not a member
      withdraw(deps(utc('10:00')), { ...base, shiftId: shift.id, personId: a.id }), // started
    ];
    const results = await Promise.allSettled(attempts);
    expect(results.every(r => r.status === 'rejected')).toBe(true);
    expect(await logsOf(event.id)).toHaveLength(0);
    expect(await assignmentsOf(event.id)).toHaveLength(3);
  });
});
