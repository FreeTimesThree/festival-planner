import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import { ASSIGNMENT_ACTION } from '#shared/domain';
import {
  countForShift,
  deleteAssignment,
  findAssignmentOfPersonInShift,
  findOverlappingAssignments,
  getMembership,
  getShift,
  insertAssignment,
  insertLog,
  lockShifts,
  updateAssignmentShift,
} from '#modules/assignments/outbound';
import { countAssignmentsForEvent, countAssignmentsForStation } from '#modules/assignments';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const H = 3600_000;
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * H);

async function setup() {
  const event = await createEvent(db);
  const person = await createMember(db, event);
  const station = await createStation(db, { eventId: event.id, name: 'Bar' });
  const base = event.startsAt;
  const shiftAt = (from: number, to: number, stationId = station.id) =>
    createShift(db, { eventId: event.id, stationId, startsAt: at(base, from), endsAt: at(base, to) });
  return { event, person, station, base, shiftAt };
}

describe('findOverlappingAssignments', () => {
  it('finds an overlapping shift with station and time, not a touching one', async () => {
    const { event, person, station, base, shiftAt } = await setup();
    const a = await shiftAt(0, 2);
    const touching = await shiftAt(2, 3);
    await createAssignment(db, { eventId: event.id, shiftId: a.id, personId: person.id });
    await createAssignment(db, { eventId: event.id, shiftId: touching.id, personId: person.id });

    const hit = await findOverlappingAssignments(db, event.id, person.id, { startsAt: at(base, 1), endsAt: at(base, 2) });
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ shiftId: a.id, stationId: station.id, stationName: 'Bar', startsAt: a.startsAt, endsAt: a.endsAt });
    expect(await findOverlappingAssignments(db, event.id, person.id, { startsAt: at(base, 3), endsAt: at(base, 4) })).toEqual([]);
  });

  it('respects excludeShiftId, orders by start, ignores other persons and events', async () => {
    const { event, person, shiftAt } = await setup();
    const other = await createMember(db, event);
    const s2 = await shiftAt(1, 3);
    const s1 = await shiftAt(0, 2);
    await createAssignment(db, { eventId: event.id, shiftId: s2.id, personId: person.id });
    await createAssignment(db, { eventId: event.id, shiftId: s1.id, personId: person.id });
    await createAssignment(db, { eventId: event.id, shiftId: s1.id, personId: other.id });
    const range = { startsAt: s1.startsAt, endsAt: s2.endsAt };

    const all = await findOverlappingAssignments(db, event.id, person.id, range);
    expect(all.map(r => r.shiftId)).toEqual([s1.id, s2.id]);
    const excl = await findOverlappingAssignments(db, event.id, person.id, range, { excludeShiftId: s1.id });
    expect(excl.map(r => r.shiftId)).toEqual([s2.id]);

    const event2 = await createEvent(db);
    expect(await findOverlappingAssignments(db, event2.id, person.id, range)).toEqual([]);
  });
});

describe('lockShifts', () => {
  it('returns the rows of the event in ascending id, ignores duplicates and foreign shifts', async () => {
    const { shiftAt } = await setup();
    const shifts = [await shiftAt(0, 1), await shiftAt(1, 2), await shiftAt(2, 3)];
    const foreign = await setup();
    const foreignShift = await foreign.shiftAt(0, 1);
    const ids = [shifts[2]!.id, shifts[0]!.id, shifts[1]!.id, shifts[0]!.id, foreignShift.id];

    const rows = await db.transaction(tx => lockShifts(tx, shifts[0]!.eventId, ids));
    expect(rows.map(r => r.id)).toEqual(shifts.map(s => s.id).sort());
    expect(await db.transaction(tx => lockShifts(tx, shifts[0]!.eventId, []))).toEqual([]);
  });
});

describe('counts', () => {
  it('per shift, per station and per event', async () => {
    const { event, person, station, shiftAt } = await setup();
    const p2 = await createMember(db, event);
    const station2 = await createStation(db, { eventId: event.id });
    const s1 = await shiftAt(0, 1);
    const s2 = await shiftAt(5, 6);
    const s3 = await shiftAt(0, 1, station2.id);
    await createAssignment(db, { eventId: event.id, shiftId: s1.id, personId: person.id });
    await createAssignment(db, { eventId: event.id, shiftId: s1.id, personId: p2.id });
    await createAssignment(db, { eventId: event.id, shiftId: s2.id, personId: person.id });

    expect(await countForShift(db, event.id, s1.id)).toBe(2);
    expect(await countForShift(db, event.id, s2.id)).toBe(1);
    expect(await countForShift(db, event.id, s3.id)).toBe(0);
    expect(await countAssignmentsForStation(db, station.id)).toBe(3);
    expect(await countAssignmentsForStation(db, station2.id)).toBe(0);
    expect(await countAssignmentsForEvent(db, event.id)).toBe(3);
  });
});

describe('reads and writes round trip', () => {
  it('getMembership and getShift filter by event', async () => {
    const { event, person, shiftAt } = await setup();
    const shift = await shiftAt(0, 1);
    const other = await createEvent(db);
    expect(await getMembership(db, event.id, person.id)).toMatchObject({ eventId: event.id, personId: person.id });
    expect(await getMembership(db, other.id, person.id)).toBeNull();
    expect(await getShift(db, event.id, shift.id)).toEqual(shift);
    expect(await getShift(db, other.id, shift.id)).toBeNull();
  });

  it('insert, find, move, delete and log', async () => {
    const { event, person, station, shiftAt } = await setup();
    const first = await shiftAt(0, 1);
    const second = await shiftAt(0, 1);

    const row = await insertAssignment(db, { eventId: event.id, shiftId: first.id, personId: person.id });
    expect(await findAssignmentOfPersonInShift(db, event.id, person.id, first.id)).toEqual(row);
    const moved = await updateAssignmentShift(db, event.id, row.id, second.id);
    expect(moved).toMatchObject({ id: row.id, shiftId: second.id });
    expect(await findAssignmentOfPersonInShift(db, event.id, person.id, first.id)).toBeNull();

    const log = await insertLog(db, {
      eventId: event.id,
      shiftId: second.id,
      previousShiftId: first.id,
      personId: person.id,
      stationId: station.id,
      previousStationId: station.id,
      action: ASSIGNMENT_ACTION.STATION_CHANGED,
      authorId: person.id,
    });
    expect(log).toMatchObject({ shiftId: second.id, previousShiftId: first.id });

    expect(await deleteAssignment(db, event.id, row.id)).toBe(true);
    expect(await deleteAssignment(db, event.id, row.id)).toBe(false);
    expect(await findAssignmentOfPersonInShift(db, event.id, person.id, second.id)).toBeNull();
  });
});
