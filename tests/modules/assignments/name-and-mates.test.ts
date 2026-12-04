import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignment, assignmentLog, person } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import {
  assignPerson,
  changeShift,
  listShiftMates,
  movePerson,
  NameRequiredError,
  removePerson,
  signUp,
  withdraw,
} from '#modules/assignments';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const makeDeps = () => ({ db, clock: () => new Date('2026-07-01T08:00:00Z') });
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);

async function setup() {
  const event = await createEvent(db);
  const bar = await createStation(db, { eventId: event.id });
  const mk = (from: string, to: string) =>
    createShift(db, { eventId: event.id, stationId: bar.id, startsAt: utc(from), endsAt: utc(to), capacity: 5 });
  return { event, a: await mk('10:00', '11:00'), b: await mk('12:00', '13:00'), c: await mk('14:00', '15:00') };
}
const rowsOf = async (eventId: string) => ({
  assignments: await db.select().from(assignment).where(eq(assignment.eventId, eventId)),
  logs: await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId)),
});

describe('name requirement for self sign-up', () => {
  it.each([null, '', '   '])('signUp refuses name %j, changes nothing, works once named', async (name) => {
    const { event, a } = await setup();
    const helper = await createMember(db, event, { name });
    const input = { eventId: event.id, shiftId: a.id, personId: helper.id };
    await expect(signUp(makeDeps(), input)).rejects.toBeInstanceOf(NameRequiredError);
    expect(await rowsOf(event.id)).toEqual({ assignments: [], logs: [] });
    await db.update(person).set({ name: 'Alias' }).where(eq(person.id, helper.id));
    await expect(signUp(makeDeps(), input)).resolves.toBeTruthy();
    expect((await rowsOf(event.id)).assignments).toHaveLength(1);
  });

  it('changeShift refuses an unnamed person and changes nothing; withdraw works', async () => {
    const { event, a, b } = await setup();
    const helper = await createMember(db, event, { name: null });
    await createAssignment(db, { eventId: event.id, shiftId: a.id, personId: helper.id });
    await expect(changeShift(makeDeps(), { eventId: event.id, fromShiftId: a.id, toShiftId: b.id, personId: helper.id }))
      .rejects.toBeInstanceOf(NameRequiredError);
    expect(await rowsOf(event.id)).toMatchObject({ assignments: [{ shiftId: a.id }], logs: [] });

    await db.update(person).set({ name: 'Alias' }).where(eq(person.id, helper.id));
    await changeShift(makeDeps(), { eventId: event.id, fromShiftId: a.id, toShiftId: b.id, personId: helper.id });
    expect((await rowsOf(event.id)).assignments).toMatchObject([{ shiftId: b.id }]);
  });

  it('withdraw and the manager use cases do not need a name', async () => {
    const { event, a, b, c } = await setup();
    const manager = await createMember(db, event, { isManager: true });
    const helper = await createMember(db, event, { name: null });
    await createAssignment(db, { eventId: event.id, shiftId: a.id, personId: helper.id });
    await withdraw(makeDeps(), { eventId: event.id, shiftId: a.id, personId: helper.id });
    expect((await rowsOf(event.id)).assignments).toHaveLength(0);

    const m = { eventId: event.id, actorId: manager.id, personId: helper.id };
    await assignPerson(makeDeps(), { ...m, shiftId: a.id });
    await movePerson(makeDeps(), { ...m, fromShiftId: a.id, toShiftId: b.id });
    await removePerson(makeDeps(), { ...m, shiftId: b.id });
    await assignPerson(makeDeps(), { ...m, shiftId: c.id });
    expect((await rowsOf(event.id)).assignments).toHaveLength(1);
  });
});

describe('listShiftMates', () => {
  it('returns the other people of the requested shifts only, ordered, id and name only', async () => {
    const { event, a, b, c } = await setup();
    const me = await createMember(db, event, { name: 'Me' });
    const zed = await createMember(db, event, { name: 'Zed' });
    const amy = await createMember(db, event, { name: 'Amy' });
    const anon = await createMember(db, event, { name: null });
    for (const [shift, who] of [[a, me], [a, zed], [a, amy], [a, anon], [b, me], [b, zed], [c, amy]] as const) {
      await createAssignment(db, { eventId: event.id, shiftId: shift.id, personId: who.id });
    }

    const mates = await listShiftMates(db, event.id, me.id, [a.id, b.id]);
    expect(mates).toEqual([
      { shiftId: a.id, personId: anon.id, name: null },
      { shiftId: a.id, personId: amy.id, name: 'Amy' },
      { shiftId: a.id, personId: zed.id, name: 'Zed' },
      { shiftId: b.id, personId: zed.id, name: 'Zed' },
    ].sort((x, y) => x.shiftId.localeCompare(y.shiftId)));
    for (const row of mates) {
      expect(Object.keys(row).sort()).toEqual(['name', 'personId', 'shiftId']);
    }
    expect(JSON.stringify(mates)).not.toContain('@');
    expect(mates.some(r => r.personId === me.id)).toBe(false);
    expect(await listShiftMates(db, event.id, me.id, [a.id, b.id])).toEqual(mates);
    expect(await listShiftMates(db, event.id, me.id, [])).toEqual([]);
  });

  it('does not return shifts of another event', async () => {
    const one = await setup();
    const two = await setup();
    const me = await createMember(db, one.event, { name: 'Me' });
    const other = await createMember(db, two.event, { name: 'Other' });
    await createAssignment(db, { eventId: two.event.id, shiftId: two.a.id, personId: other.id });
    expect(await listShiftMates(db, one.event.id, me.id, [two.a.id])).toEqual([]);
  });
});
