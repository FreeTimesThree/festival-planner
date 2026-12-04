import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { membership, person, station } from '../../server/database/schema';
import { createTestDb } from './db';
import {
  createAssignment,
  createEvent,
  createMember,
  createMembership,
  createPerson,
  createShift,
  createStation,
} from './factories';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

describe('factories return rows', () => {
  it('createPerson: UUID id, random unique emails, overrides win', async () => {
    const a = await createPerson(db);
    const b = await createPerson(db);
    expect(a.id).toMatch(UUID);
    expect(a.email).not.toBe(b.email);
    expect(a.name).toBeNull();

    const named = await createPerson(db, { name: 'Anna', email: 'anna@example.test' });
    expect(named).toMatchObject({ name: 'Anna', email: 'anna@example.test' });
  });

  it('createEvent: UUID id, ongoing, owner person only, valid window, overrides win', async () => {
    const ev = await createEvent(db);
    expect(ev.id).toMatch(UUID);
    expect(ev.status).toBe('ongoing');
    expect(ev.timezone).toBe('Europe/Berlin');
    expect(ev.startsAt.getTime()).toBeLessThan(ev.endsAt.getTime());

    const [owner] = await db.select().from(person).where(eq(person.id, ev.ownerId));
    expect(owner).toBeDefined();
    const memberships = await db.select().from(membership).where(eq(membership.eventId, ev.id));
    expect(memberships).toHaveLength(0);

    const concept = await createEvent(db, { name: 'Planung', status: 'concept' });
    expect(concept).toMatchObject({ name: 'Planung', status: 'concept' });
  });

  it('createMembership: flags default to false, overrides win', async () => {
    const ev = await createEvent(db);
    const p = await createPerson(db);
    const plain = await createMembership(db, { eventId: ev.id, personId: p.id });
    expect(plain).toMatchObject({ isManager: false, isOwner: false });

    const m = await createPerson(db);
    const manager = await createMembership(db, { eventId: ev.id, personId: m.id, isManager: true });
    expect(manager).toMatchObject({ isManager: true, isOwner: false });
  });

  it('createMember: person plus membership with flags', async () => {
    const ev = await createEvent(db);
    const helper = await createMember(db, ev);
    const manager = await createMember(db, ev, { isManager: true });
    expect(helper.id).toMatch(UUID);

    const rows = await db.select().from(membership).where(eq(membership.eventId, ev.id));
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.personId === helper.id)).toMatchObject({ isManager: false, isOwner: false });
    expect(rows.find(r => r.personId === manager.id)).toMatchObject({ isManager: true, isOwner: false });
  });

  it('createStation: UUID id and distinct default names, overrides win', async () => {
    const ev = await createEvent(db);
    const a = await createStation(db, { eventId: ev.id });
    const b = await createStation(db, { eventId: ev.id });
    expect(a.id).toMatch(UUID);
    expect(a.name).not.toBe('');
    expect(a.name).not.toBe(b.name);

    const named = await createStation(db, { eventId: ev.id, name: 'Kasse', location: 'Zelt 2' });
    expect(named).toMatchObject({ name: 'Kasse', location: 'Zelt 2' });
  });

  it('createShift: one hour inside the event window and capacity 2 by default, overrides win', async () => {
    const ev = await createEvent(db);
    const st = await createStation(db, { eventId: ev.id });
    const s = await createShift(db, { eventId: ev.id, stationId: st.id });
    expect(s.id).toMatch(UUID);
    expect(s.capacity).toBe(2);
    expect(s.endsAt.getTime() - s.startsAt.getTime()).toBe(60 * 60 * 1000);
    expect(s.startsAt.getTime()).toBeGreaterThanOrEqual(ev.startsAt.getTime());
    expect(s.endsAt.getTime()).toBeLessThanOrEqual(ev.endsAt.getTime());

    const custom = await createShift(db, {
      eventId: ev.id,
      stationId: st.id,
      capacity: 5,
      startsAt: new Date('2026-07-10T08:00:00Z'),
      endsAt: new Date('2026-07-10T09:30:00Z'),
    });
    expect(custom.capacity).toBe(5);
    expect(custom.endsAt.toISOString()).toBe('2026-07-10T09:30:00.000Z');
  });

  it('createAssignment: UUID id, keeps the given references', async () => {
    const ev = await createEvent(db);
    const p = await createMember(db, ev);
    const st = await createStation(db, { eventId: ev.id });
    const sh = await createShift(db, { eventId: ev.id, stationId: st.id });

    const a = await createAssignment(db, { eventId: ev.id, shiftId: sh.id, personId: p.id });
    expect(a.id).toMatch(UUID);
    expect(a).toMatchObject({ eventId: ev.id, shiftId: sh.id, personId: p.id });
  });

  it('a shift of another event is not accepted for an assignment (composite key)', async () => {
    const ev = await createEvent(db);
    const other = await createEvent(db);
    const p = await createMember(db, ev);
    const foreign = await createShift(db, { eventId: other.id, stationId: (await createStation(db, { eventId: other.id })).id });
    await expect(createAssignment(db, { eventId: ev.id, shiftId: foreign.id, personId: p.id }))
      .rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it('station rows keep their event id', async () => {
    const ev = await createEvent(db);
    const s = await createStation(db, { eventId: ev.id });
    const [row] = await db.select().from(station).where(eq(station.id, s.id));
    expect(row?.eventId).toBe(ev.id);
  });
});
