// Test factories: each one inserts a single row through the given database handle and returns it.
// The handle may be the one from createTestDb() or a transaction handle (withTransaction).
// Tests isolate themselves by creating their own event; there is no cleanup.
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type * as schema from '../../server/database/schema'
import { assignment, event, membership, person, slot, station, stationSlot } from '../../server/database/schema'
import { EVENT_STATUS } from '../../shared/domain/event-status'
import { STATION_KIND } from '../../shared/domain/station-kind'
import { DEFAULT_ZONE } from '../../shared/time/zones'

type Db = PgDatabase<PgQueryResultHKT, typeof schema>

const HOUR_MS = 60 * 60 * 1000

// Four days, 10 to 14 July 2026 in Europe/Berlin (CEST, UTC+2).
const DEFAULT_EVENT_START = new Date('2026-07-09T22:00:00Z')
const DEFAULT_EVENT_END = new Date('2026-07-13T22:00:00Z')

function one<T>(rows: T[]): T {
  const [row] = rows
  if (!row) {
    throw new Error('factory insert returned no row')
  }
  return row
}

function randomEmail(): string {
  return `${randomUUID()}@example.test`
}

export async function createPerson(db: Db, overrides: Partial<typeof person.$inferInsert> = {}) {
  return one(await db.insert(person).values({ email: randomEmail(), ...overrides }).returning())
}

export async function createEvent(db: Db, overrides: Partial<typeof event.$inferInsert> = {}) {
  const ownerId = overrides.ownerId ?? (await createPerson(db)).id
  return one(await db.insert(event).values({
    ownerId,
    name: 'Test event',
    startsAt: DEFAULT_EVENT_START,
    endsAt: DEFAULT_EVENT_END,
    timezone: DEFAULT_ZONE,
    status: EVENT_STATUS.ONGOING,
    ...overrides,
    // the owner is a person only; no membership row is created for them
  }).returning())
}

export async function createMembership(db: Db, overrides: Pick<typeof membership.$inferInsert, 'eventId' | 'personId'> & Partial<typeof membership.$inferInsert>) {
  return one(await db.insert(membership).values({
    isManager: false,
    isOwner: false,
    ...overrides,
  }).returning())
}

/** Creates a person and a membership in the event; flags default to false. Returns the person. */
export async function createMember(db: Db, eventRef: { id: string }, flags: { isManager?: boolean, isOwner?: boolean } = {}) {
  const member = await createPerson(db)
  await createMembership(db, { eventId: eventRef.id, personId: member.id, ...flags })
  return member
}

/** Default: one hour long, starting one hour after the event starts. Reads the event window if not overridden. */
export async function createSlot(db: Db, overrides: Pick<typeof slot.$inferInsert, 'eventId'> & Partial<typeof slot.$inferInsert>) {
  let startsAt = overrides.startsAt
  if (startsAt === undefined) {
    const [parent] = await db
      .select({ startsAt: event.startsAt })
      .from(event)
      .where(eq(event.id, overrides.eventId))
    if (!parent) {
      throw new Error(`createSlot: event ${overrides.eventId} not found`)
    }
    startsAt = new Date(parent.startsAt.getTime() + HOUR_MS)
  }
  const endsAt = overrides.endsAt ?? new Date(startsAt.getTime() + HOUR_MS)
  return one(await db.insert(slot).values({
    name: 'Slot',
    ...overrides,
    startsAt,
    endsAt,
  }).returning())
}

export async function createStation(db: Db, overrides: Pick<typeof station.$inferInsert, 'eventId'> & Partial<typeof station.$inferInsert>) {
  return one(await db.insert(station).values({
    name: `Station ${randomUUID().slice(0, 8)}`,
    kind: STATION_KIND.NORMAL,
    ...overrides,
  }).returning())
}

/** The floater station: kind floater, empty name (the label comes from i18n). Only one per event. */
export async function createFloaterStation(db: Db, overrides: Pick<typeof station.$inferInsert, 'eventId'> & Partial<typeof station.$inferInsert>) {
  return one(await db.insert(station).values({
    ...overrides,
    name: '',
    kind: STATION_KIND.FLOATER,
  }).returning())
}

export async function createStationSlot(db: Db, overrides: Pick<typeof stationSlot.$inferInsert, 'eventId' | 'stationId' | 'slotId'> & Partial<typeof stationSlot.$inferInsert>) {
  return one(await db.insert(stationSlot).values({
    required: 2,
    ...overrides,
  }).returning())
}

export async function createAssignment(db: Db, overrides: Pick<typeof assignment.$inferInsert, 'eventId' | 'slotId' | 'personId' | 'stationId'> & Partial<typeof assignment.$inferInsert>) {
  return one(await db.insert(assignment).values(overrides).returning())
}
