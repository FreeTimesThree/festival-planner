// Test factories: each one inserts a single row through the given database handle and returns it.
// The handle may be the one from createTestDb() or a transaction handle (withTransaction).
// Tests isolate themselves by creating their own event; there is no cleanup.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from '../../server/database/schema';
import { assignment, event, membership, person, shift, station } from '../../server/database/schema';
import { EVENT_STATUS } from '#shared/domain/event-status';
import { DEFAULT_ZONE } from '#shared/time/zones';

type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const HOUR_MS = 60 * 60 * 1000;

// Four days, 10 to 14 July 2026 in Europe/Berlin (CEST, UTC+2).
const DEFAULT_EVENT_START = new Date('2026-07-09T22:00:00Z');
const DEFAULT_EVENT_END = new Date('2026-07-13T22:00:00Z');

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) {
    throw new Error('factory insert returned no row');
  }
  return row;
}

function randomEmail(): string {
  return `${randomUUID()}@example.test`;
}

export async function createPerson(db: Db, overrides: Partial<typeof person.$inferInsert> = {}) {
  return one(await db.insert(person).values({ email: randomEmail(), ...overrides }).returning());
}

export async function createEvent(db: Db, overrides: Partial<typeof event.$inferInsert> = {}) {
  const ownerId = overrides.ownerId ?? (await createPerson(db)).id;
  return one(await db.insert(event).values({
    ownerId,
    name: 'Test event',
    startsAt: DEFAULT_EVENT_START,
    endsAt: DEFAULT_EVENT_END,
    timezone: DEFAULT_ZONE,
    status: EVENT_STATUS.ONGOING,
    ...overrides,
    // the owner is a person only; no membership row is created for them
  }).returning());
}

export async function createMembership(db: Db, overrides: Pick<typeof membership.$inferInsert, 'eventId' | 'personId'> & Partial<typeof membership.$inferInsert>) {
  return one(await db.insert(membership).values({
    isManager: false,
    isOwner: false,
    ...overrides,
  }).returning());
}

/** Creates a person and a membership in the event; flags default to false. Returns the person. */
export async function createMember(
  db: Db,
  eventRef: { id: string },
  flags: { isManager?: boolean, isOwner?: boolean, name?: string | null } = {},
) {
  const { name = `Member ${randomUUID().slice(0, 8)}`, ...membershipFlags } = flags;
  const member = await createPerson(db, { name });
  await createMembership(db, { eventId: eventRef.id, personId: member.id, ...membershipFlags });
  return member;
}

export async function createStation(db: Db, overrides: Pick<typeof station.$inferInsert, 'eventId'> & Partial<typeof station.$inferInsert>) {
  return one(await db.insert(station).values({
    name: `Station ${randomUUID().slice(0, 8)}`,
    ...overrides,
  }).returning());
}

/** Default: one hour long, starting one hour after the event starts (reads the event window), capacity 2. */
export async function createShift(db: Db, overrides: Pick<typeof shift.$inferInsert, 'eventId' | 'stationId'> & Partial<typeof shift.$inferInsert>) {
  let startsAt = overrides.startsAt;
  if (startsAt === undefined) {
    const [parent] = await db
      .select({ startsAt: event.startsAt })
      .from(event)
      .where(eq(event.id, overrides.eventId));
    if (!parent) {
      throw new Error(`createShift: event ${overrides.eventId} not found`);
    }
    startsAt = new Date(parent.startsAt.getTime() + HOUR_MS);
  }
  const endsAt = overrides.endsAt ?? new Date(startsAt.getTime() + HOUR_MS);
  return one(await db.insert(shift).values({
    capacity: 2,
    ...overrides,
    startsAt,
    endsAt,
  }).returning());
}

export async function createAssignment(db: Db, overrides: Pick<typeof assignment.$inferInsert, 'eventId' | 'shiftId' | 'personId'> & Partial<typeof assignment.$inferInsert>) {
  return one(await db.insert(assignment).values(overrides).returning());
}
