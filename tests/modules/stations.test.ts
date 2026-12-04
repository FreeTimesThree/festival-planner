import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { assignment, shift } from '../../server/database/schema';
import { createTestDb } from '../helpers/db';
import {
  createAssignment,
  createEvent,
  createMember,
  createShift,
  createStation as insertStation,
} from '../helpers/factories';
import { EVENT_STATUS } from '#shared/domain';
import { ValidationError } from '#shared/errors';
import { EventArchivedError } from '#modules/events';
import {
  createStation,
  deleteStation,
  listStations,
  StationHasAssignmentsError,
  StationNotFoundError,
  updateStation,
} from '#modules/stations';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const deps = () => ({ db });

async function setup(status: typeof EVENT_STATUS[keyof typeof EVENT_STATUS] = EVENT_STATUS.ONGOING) {
  const event = await createEvent(db, { status });
  const st = await insertStation(db, { eventId: event.id });
  return { event, st };
}

describe('stations', () => {
  it('creates, updates and lists a station', async () => {
    const event = await createEvent(db);
    const created = await createStation(deps(), { eventId: event.id, name: '  Bar  ', location: ' Hall 1 ', description: 'Rubber boots' });
    expect(created).toMatchObject({ name: 'Bar', location: 'Hall 1', description: 'Rubber boots' });
    const updated = await updateStation(deps(), { eventId: event.id, stationId: created.id, name: 'Bar 2' });
    expect(updated).toMatchObject({ name: 'Bar 2', location: 'Hall 1' });
    const cleared = await updateStation(deps(), { eventId: event.id, stationId: created.id, location: '', description: '' });
    expect(cleared).toMatchObject({ location: null, description: null });
    expect((await listStations(db, event.id)).map(s => s.id)).toEqual([created.id]);
  });

  it('rejects whitespace-only and empty names', async () => {
    const event = await createEvent(db);
    await expect(createStation(deps(), { eventId: event.id, name: '   ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(createStation(deps(), { eventId: event.id, name: '' })).rejects.toBeInstanceOf(ValidationError);
    const st = await createStation(deps(), { eventId: event.id, name: 'X' });
    await expect(updateStation(deps(), { eventId: event.id, stationId: st.id, name: ' ' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('deletes a station without assignments together with its shifts', async () => {
    const { event, st } = await setup();
    const other = await insertStation(db, { eventId: event.id });
    await createShift(db, { eventId: event.id, stationId: st.id });
    await createShift(db, { eventId: event.id, stationId: st.id });
    const kept = await createShift(db, { eventId: event.id, stationId: other.id });
    await deleteStation(deps(), { eventId: event.id, stationId: st.id });
    expect((await listStations(db, event.id)).map(s => s.id)).toEqual([other.id]);
    expect((await db.select().from(shift).where(eq(shift.eventId, event.id))).map(s => s.id)).toEqual([kept.id]);
  });

  it('refuses to delete a station while one of its shifts has an assignment', async () => {
    const { event, st } = await setup();
    await createShift(db, { eventId: event.id, stationId: st.id });
    const s2 = await createShift(db, { eventId: event.id, stationId: st.id });
    const p = await createMember(db, event);
    await createAssignment(db, { eventId: event.id, shiftId: s2.id, personId: p.id });
    const ref = { eventId: event.id, stationId: st.id };

    await expect(deleteStation(deps(), ref)).rejects.toMatchObject({ name: 'StationHasAssignmentsError', count: 1 });
    await expect(deleteStation(deps(), ref)).rejects.toBeInstanceOf(StationHasAssignmentsError);
    expect(await listStations(db, event.id)).toHaveLength(1);
    expect(await db.select().from(shift).where(eq(shift.eventId, event.id))).toHaveLength(2);

    await db.delete(assignment).where(eq(assignment.eventId, event.id));
    await deleteStation(deps(), ref);
    expect(await listStations(db, event.id)).toHaveLength(0);
    expect(await db.select().from(shift).where(eq(shift.eventId, event.id))).toHaveLength(0);
  });

  it('rejects ids of another event as not found', async () => {
    const a = await setup();
    const b = await setup();
    await expect(updateStation(deps(), { eventId: a.event.id, stationId: b.st.id, name: 'x' })).rejects.toBeInstanceOf(StationNotFoundError);
    await expect(deleteStation(deps(), { eventId: a.event.id, stationId: b.st.id })).rejects.toBeInstanceOf(StationNotFoundError);
    expect(await listStations(db, b.event.id)).toHaveLength(1);
  });

  it('archived events reject every write; concept and ongoing work', async () => {
    const { event, st } = await setup(EVENT_STATUS.ARCHIVED);
    const ref = { eventId: event.id, stationId: st.id };
    await expect(createStation(deps(), { eventId: event.id, name: 'x' })).rejects.toBeInstanceOf(EventArchivedError);
    await expect(updateStation(deps(), { ...ref, name: 'x' })).rejects.toBeInstanceOf(EventArchivedError);
    await expect(deleteStation(deps(), ref)).rejects.toBeInstanceOf(EventArchivedError);

    for (const status of [EVENT_STATUS.CONCEPT, EVENT_STATUS.ONGOING]) {
      const ok = await setup(status);
      await createStation(deps(), { eventId: ok.event.id, name: 'x' });
      await deleteStation(deps(), { eventId: ok.event.id, stationId: ok.st.id });
    }
  });
});
