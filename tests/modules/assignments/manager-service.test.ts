import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, assignmentLog } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createPerson, createShift, createStation } from '../../helpers/factories';
import { ASSIGNMENT_ACTION, EVENT_STATUS } from '#shared/domain';
import {
  AlreadySignedUpError,
  assignPerson,
  countAssignmentsByShift,
  countAssignmentsForShift,
  EventNotOngoingError,
  listAssignmentsForPerson,
  listAssignmentsForShift,
  listConflictsForShiftTimeChange,
  movePerson,
  NotManagerError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  removePerson,
  ShiftFullError,
  ShiftNotFoundError,
} from '#modules/assignments';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);
const RUNNING = utc('11:00'); // inside the shift 10:00-12:00
const deps = (now: Date = RUNNING) => ({ db, clock: () => now });

const logsOf = (eventId: string) => db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId));
const assignmentsOf = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId));

/** Stations Bar and Kasse, each with a 10:00-12:00 shift of the given capacity. */
async function setup(capacity = 2) {
  const event = await createEvent(db);
  const bar = await createStation(db, { eventId: event.id, name: 'Bar' });
  const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' });
  const barShift = await createShift(db, { eventId: event.id, stationId: bar.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity });
  const kasseShift = await createShift(db, { eventId: event.id, stationId: kasse.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity });
  const manager = await createMember(db, event, { isManager: true });
  const owner = await createMember(db, event, { isOwner: true });
  const plain = await createMember(db, event);
  return { event, bar, kasse, barShift, kasseShift, manager, owner, plain };
}

describe('manager paths in a running shift', () => {
  it('assign, move and remove after shift start succeed, log rows carry the manager author', async () => {
    const { event, bar, kasse, barShift, kasseShift, manager, plain } = await setup();
    const base = { eventId: event.id, personId: plain.id, actorId: manager.id };

    const assigned = await assignPerson(deps(), { ...base, shiftId: barShift.id });
    expect(assigned.assignment).toMatchObject({ personId: plain.id, shiftId: barShift.id });
    expect(assigned.changes).toEqual([{ shiftId: barShift.id, capacity: 2, countAfter: 1 }]);
    const moved = await movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id });
    expect(moved.assignment.shiftId).toBe(kasseShift.id);
    const removed = await removePerson(deps(), { ...base, shiftId: kasseShift.id });
    expect(removed.assignment).toMatchObject({ personId: plain.id, shiftId: kasseShift.id });

    expect(await assignmentsOf(event.id)).toHaveLength(0);
    const logs = await logsOf(event.id);
    expect(logs).toHaveLength(3);
    const byAction = Object.fromEntries(logs.map(l => [l.action, l]));
    expect(byAction[ASSIGNMENT_ACTION.ASSIGNED_BY_MANAGER]).toMatchObject({
      authorId: manager.id, personId: plain.id, shiftId: barShift.id, stationId: bar.id, previousShiftId: null, previousStationId: null,
    });
    expect(byAction[ASSIGNMENT_ACTION.MOVED_BY_MANAGER]).toMatchObject({
      authorId: manager.id, shiftId: kasseShift.id, stationId: kasse.id, previousShiftId: barShift.id, previousStationId: bar.id,
    });
    expect(byAction[ASSIGNMENT_ACTION.REMOVED_BY_MANAGER]).toMatchObject({
      authorId: manager.id, shiftId: kasseShift.id, stationId: null, previousStationId: kasse.id,
    });
  });

  it('works in a past shift too (assign, move, remove)', async () => {
    const { event, barShift, kasseShift, manager, plain } = await setup();
    const late = deps(utc('20:00'));
    const base = { eventId: event.id, personId: plain.id, actorId: manager.id };
    await expect(assignPerson(late, { ...base, shiftId: barShift.id })).resolves.toBeDefined();
    await expect(movePerson(late, { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id })).resolves.toBeDefined();
    await expect(removePerson(late, { ...base, shiftId: kasseShift.id })).resolves.toBeDefined();
  });

  it('an owner works like a manager', async () => {
    const { event, barShift, kasseShift, owner, plain } = await setup();
    const base = { eventId: event.id, personId: plain.id, actorId: owner.id };
    await assignPerson(deps(), { ...base, shiftId: barShift.id });
    await movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id });
    await removePerson(deps(), { ...base, shiftId: kasseShift.id });
    expect(await logsOf(event.id)).toHaveLength(3);
  });

  it('a helper-only member, a non-member and a manager of another event throw NotManagerError, nothing changes', async () => {
    const { event, barShift, kasseShift, plain } = await setup();
    const target = await createMember(db, event);
    await createAssignment(db, { eventId: event.id, shiftId: barShift.id, personId: target.id });
    const otherEvent = await createEvent(db);
    const foreignManager = await createMember(db, otherEvent, { isManager: true });
    const stranger = await createPerson(db);
    for (const actorId of [plain.id, stranger.id, foreignManager.id]) {
      await expect(assignPerson(deps(), { eventId: event.id, shiftId: kasseShift.id, personId: plain.id, actorId }))
        .rejects.toBeInstanceOf(NotManagerError);
      await expect(movePerson(deps(), { eventId: event.id, fromShiftId: barShift.id, toShiftId: kasseShift.id, personId: target.id, actorId }))
        .rejects.toBeInstanceOf(NotManagerError);
      await expect(removePerson(deps(), { eventId: event.id, shiftId: barShift.id, personId: target.id, actorId }))
        .rejects.toBeInstanceOf(NotManagerError);
    }
    expect(await assignmentsOf(event.id)).toHaveLength(1);
    expect(await logsOf(event.id)).toHaveLength(0);
  });
});

describe('capacity is a hard maximum for managers', () => {
  it('assigning to a full shift throws ShiftFullError without override; the count stays', async () => {
    const { event, barShift, manager } = await setup(1);
    const [a, b] = [await createMember(db, event), await createMember(db, event)];
    const base = { eventId: event.id, shiftId: barShift.id, actorId: manager.id };
    await assignPerson(deps(), { ...base, personId: a.id });

    const err = await assignPerson(deps(), { ...base, personId: b.id }).catch(e => e);
    expect(err).toBeInstanceOf(ShiftFullError);
    expect(err).toMatchObject({ capacity: 1, current: 1 });
    // an override flag from an old caller changes nothing
    await expect(assignPerson(deps(), { ...base, personId: b.id, confirmOverstaffing: true } as never))
      .rejects.toBeInstanceOf(ShiftFullError);
    expect(await assignmentsOf(event.id)).toHaveLength(1);
    expect(await logsOf(event.id)).toHaveLength(1);
  });

  it('movePerson onto a full shift throws ShiftFullError and keeps the person where they are', async () => {
    const { event, barShift, kasseShift, manager } = await setup(1);
    const [a, b] = [await createMember(db, event), await createMember(db, event)];
    await createAssignment(db, { eventId: event.id, shiftId: barShift.id, personId: a.id });
    await createAssignment(db, { eventId: event.id, shiftId: kasseShift.id, personId: b.id });
    await expect(movePerson(deps(), {
      eventId: event.id, fromShiftId: kasseShift.id, toShiftId: barShift.id, personId: b.id, actorId: manager.id,
    })).rejects.toMatchObject({ code: 'shift_full', capacity: 1, current: 1 });
    expect(await countAssignmentsForShift(db, kasseShift.id)).toBe(1);
    expect(await countAssignmentsForShift(db, barShift.id)).toBe(1);
  });

  it('removing frees the place for the next assignment', async () => {
    const { event, barShift, manager } = await setup(1);
    const [a, b] = [await createMember(db, event), await createMember(db, event)];
    const base = { eventId: event.id, shiftId: barShift.id, actorId: manager.id };
    await assignPerson(deps(), { ...base, personId: a.id });
    const removed = await removePerson(deps(), { ...base, personId: a.id });
    expect(removed.changes).toEqual([{ shiftId: barShift.id, capacity: 1, countAfter: 0 }]);
    await expect(assignPerson(deps(), { ...base, personId: b.id })).resolves.toBeDefined();
  });
});

describe('rejections', () => {
  it('overlap names the conflicting shift and is not overridable; touching shifts are fine', async () => {
    const { event, bar, barShift, manager, plain } = await setup();
    const kasse2 = await createStation(db, { eventId: event.id, name: 'Kasse2' });
    const late = await createShift(db, { eventId: event.id, stationId: kasse2.id, startsAt: utc('11:30'), endsAt: utc('13:00') });
    const touching = await createShift(db, { eventId: event.id, stationId: kasse2.id, startsAt: utc('12:00'), endsAt: utc('13:00') });
    await createAssignment(db, { eventId: event.id, shiftId: barShift.id, personId: plain.id });

    const err = await assignPerson(deps(), { eventId: event.id, shiftId: late.id, personId: plain.id, actorId: manager.id }).catch(e => e);
    expect(err).toBeInstanceOf(OverlapError);
    expect(err.conflict).toEqual({ shiftId: barShift.id, stationId: bar.id, stationName: 'Bar', startsAt: utc('10:00'), endsAt: utc('12:00') });
    await expect(assignPerson(deps(), { eventId: event.id, shiftId: touching.id, personId: plain.id, actorId: manager.id }))
      .resolves.toBeDefined();
  });

  it('a move that would overlap another shift of the person is rejected; the shift being left does not count', async () => {
    const { event, barShift, kasseShift, manager, plain } = await setup();
    const kasse2 = await createStation(db, { eventId: event.id, name: 'Kasse2' });
    const afternoon = await createShift(db, { eventId: event.id, stationId: kasse2.id, startsAt: utc('13:00'), endsAt: utc('15:00') });
    const overlapsAfternoon = await createShift(db, { eventId: event.id, stationId: kasse2.id, startsAt: utc('14:00'), endsAt: utc('16:00') });
    await createAssignment(db, { eventId: event.id, shiftId: barShift.id, personId: plain.id });
    await createAssignment(db, { eventId: event.id, shiftId: afternoon.id, personId: plain.id });
    const base = { eventId: event.id, personId: plain.id, actorId: manager.id };

    await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: overlapsAfternoon.id }))
      .rejects.toMatchObject({ code: 'overlap', conflict: { shiftId: afternoon.id } });
    await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id })).resolves.toBeDefined();
  });

  it('a non-member target throws NotMemberError', async () => {
    const { event, barShift, kasseShift, manager } = await setup();
    const stranger = await createPerson(db);
    const base = { eventId: event.id, personId: stranger.id, actorId: manager.id };
    await expect(assignPerson(deps(), { ...base, shiftId: barShift.id })).rejects.toBeInstanceOf(NotMemberError);
    await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id })).rejects.toBeInstanceOf(NotMemberError);
    await expect(removePerson(deps(), { ...base, shiftId: barShift.id })).rejects.toBeInstanceOf(NotMemberError);
  });

  it('an unknown shift or one of another event throws ShiftNotFoundError', async () => {
    const { event, barShift, manager, plain } = await setup();
    const other = await setup();
    const base = { eventId: event.id, personId: plain.id, actorId: manager.id };
    for (const shiftId of [randomUUID(), other.barShift.id]) {
      await expect(assignPerson(deps(), { ...base, shiftId })).rejects.toBeInstanceOf(ShiftNotFoundError);
      await expect(removePerson(deps(), { ...base, shiftId })).rejects.toBeInstanceOf(ShiftNotFoundError);
      await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: shiftId })).rejects.toBeInstanceOf(ShiftNotFoundError);
    }
  });

  it.each([EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED])('event in %s: everything throws EventNotOngoingError', async (status) => {
    const event = await createEvent(db, { status });
    const station = await createStation(db, { eventId: event.id });
    const shift = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00') });
    const manager = await createMember(db, event, { isManager: true });
    const person = await createMember(db, event);
    const base = { eventId: event.id, personId: person.id, actorId: manager.id };
    await expect(assignPerson(deps(), { ...base, shiftId: shift.id })).rejects.toBeInstanceOf(EventNotOngoingError);
    await expect(movePerson(deps(), { ...base, fromShiftId: shift.id, toShiftId: shift.id })).rejects.toBeInstanceOf(EventNotOngoingError);
    await expect(removePerson(deps(), { ...base, shiftId: shift.id })).rejects.toBeInstanceOf(EventNotOngoingError);
  });

  it('NotSignedUp / AlreadySignedUp cases log nothing', async () => {
    const { event, barShift, kasseShift, manager, plain } = await setup();
    const base = { eventId: event.id, personId: plain.id, actorId: manager.id };
    await expect(removePerson(deps(), { ...base, shiftId: barShift.id })).rejects.toBeInstanceOf(NotSignedUpError);
    await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: kasseShift.id })).rejects.toBeInstanceOf(NotSignedUpError);
    await assignPerson(deps(), { ...base, shiftId: barShift.id });
    await expect(assignPerson(deps(), { ...base, shiftId: barShift.id })).rejects.toBeInstanceOf(AlreadySignedUpError);
    await expect(movePerson(deps(), { ...base, fromShiftId: barShift.id, toShiftId: barShift.id })).rejects.toBeInstanceOf(AlreadySignedUpError);
    expect(await logsOf(event.id)).toHaveLength(1);
  });
});

describe('queries', () => {
  it('counts per shift, per event and lists the assignments of a shift and of a person', async () => {
    const { event, bar, barShift, kasseShift, manager, plain } = await setup();
    const other = await createMember(db, event);
    await assignPerson(deps(), { eventId: event.id, shiftId: barShift.id, personId: plain.id, actorId: manager.id });
    await assignPerson(deps(), { eventId: event.id, shiftId: barShift.id, personId: other.id, actorId: manager.id });
    await assignPerson(deps(), { eventId: event.id, shiftId: kasseShift.id, personId: manager.id, actorId: manager.id });

    expect(await countAssignmentsForShift(db, barShift.id)).toBe(2);
    expect(Object.fromEntries(await countAssignmentsByShift(db, event.id))).toEqual({ [barShift.id]: 2, [kasseShift.id]: 1 });
    const ofShift = await listAssignmentsForShift(db, event.id, barShift.id);
    expect(ofShift.map(r => r.personId).sort()).toEqual([plain.id, other.id].sort());
    expect(ofShift[0]!.createdAt).toBeInstanceOf(Date);
    expect(await listAssignmentsForPerson(db, event.id, plain.id)).toMatchObject([
      { shiftId: barShift.id, stationId: bar.id, stationName: 'Bar', startsAt: utc('10:00'), endsAt: utc('12:00') },
    ]);
  });

  it('listConflictsForShiftTimeChange finds other shifts of signed-up helpers in the new range', async () => {
    const { event, kasse, barShift, kasseShift, plain } = await setup();
    const evening = await createShift(db, { eventId: event.id, stationId: kasse.id, startsAt: utc('13:00'), endsAt: utc('15:00') });
    await createAssignment(db, { eventId: event.id, shiftId: barShift.id, personId: plain.id });
    await createAssignment(db, { eventId: event.id, shiftId: evening.id, personId: plain.id });
    await createAssignment(db, { eventId: event.id, shiftId: kasseShift.id, personId: (await createMember(db, event)).id });

    const conflicts = await listConflictsForShiftTimeChange(db, event.id, barShift.id, utc('12:00'), utc('14:00'));
    expect(conflicts).toEqual([{
      personId: plain.id,
      conflict: { shiftId: evening.id, stationId: kasse.id, stationName: 'Kasse', startsAt: utc('13:00'), endsAt: utc('15:00') },
    }]);
    expect(await listConflictsForShiftTimeChange(db, event.id, barShift.id, utc('12:00'), utc('13:00'))).toEqual([]);
  });
});
