import { and, desc, eq } from 'drizzle-orm'
import type { Database, DbOrTx } from '../../database'
import { event, membership, station } from '../../database/schema'
import { countAssignmentsForEvent } from '#modules/assignments'
import { ForbiddenError, isOwnerAllowlisted } from '#modules/identity'
import { EVENT_STATUS, STATION_KIND } from '#shared/domain'
import { DEFAULT_ZONE } from '#shared/time'
import type { EventStatus } from '#shared/domain'
import { parseOrThrow } from '#shared/errors'
import { eventInputSchema, eventStatusInputSchema } from '#shared/schemas'
import { assertEventWritable, EventHasAssignmentsError, EventNotFoundError, EventStartInPastError, isStartInPast } from './event'
import type { Event } from './event'

interface Deps { db: Database }
type DateInput = Date | string

export type EventForMember = Event & { isManager: boolean, isOwner: boolean }

const toIso = (value: DateInput) => (value instanceof Date ? value.toISOString() : value)

/** Loads and locks the event row, so concurrent changes of the same event run one after the other. */
async function loadEventForUpdate(tx: DbOrTx, eventId: string): Promise<Event> {
  const [row] = await tx.select().from(event).where(eq(event.id, eventId)).limit(1).for('update')
  if (!row) {
    throw new EventNotFoundError(eventId)
  }
  return row
}

/**
 * Creates the event, the owner's membership and the floater station in one transaction.
 * Only people on the owner allowlist may do this; everyone else gets the plain `ForbiddenError`.
 */
export async function createEvent(
  deps: Deps,
  // `now`: when given, a first day before today (event zone) is refused. The routes always pass it; service tests may leave it out.
  input: { personId: string, name: string, startsAt: DateInput, endsAt: DateInput, locales: string[], defaultLocale: string, now?: Date },
): Promise<Event> {
  const data = parseOrThrow(eventInputSchema, {
    name: input.name,
    startsAt: toIso(input.startsAt),
    endsAt: toIso(input.endsAt),
    locales: input.locales,
    defaultLocale: input.defaultLocale,
  })
  if (input.now && isStartInPast(data.startsAt, input.now, DEFAULT_ZONE)) {
    throw new EventStartInPastError()
  }
  return deps.db.transaction(async (tx) => {
    if (!(await isOwnerAllowlisted(tx, input.personId))) {
      throw new ForbiddenError()
    }
    const [created] = await tx.insert(event).values({ ownerId: input.personId, ...data }).returning()
    await tx.insert(membership).values({
      eventId: created!.id,
      personId: input.personId,
      isManager: true,
      isOwner: true,
    })
    // The floater row is inserted here and not through the stations module: stations imports events
    // (getEvent, assertEventWritable), so importing stations here would make a cycle. The unique index
    // keeps it at one floater per event; the stations service guards the same invariant on its side.
    await tx.insert(station).values({ eventId: created!.id, name: '', kind: STATION_KIND.FLOATER })
    return created!
  })
}

export async function updateEvent(
  deps: Deps,
  input: {
    eventId: string
    name?: string
    startsAt?: DateInput
    endsAt?: DateInput
    locales?: string[]
    defaultLocale?: string
    /** When given, a changed start on a day before today (event zone) is refused; an unchanged start always passes. */
    now?: Date
  },
): Promise<Event> {
  return deps.db.transaction(async (tx) => {
    const current = await loadEventForUpdate(tx, input.eventId)
    assertEventWritable(current)
    // merge with the stored row so a partial change is validated as a whole
    const data = parseOrThrow(eventInputSchema, {
      name: input.name ?? current.name,
      startsAt: input.startsAt !== undefined ? toIso(input.startsAt) : current.startsAt.toISOString(),
      endsAt: input.endsAt !== undefined ? toIso(input.endsAt) : current.endsAt.toISOString(),
      locales: input.locales ?? current.locales,
      defaultLocale: input.defaultLocale ?? current.defaultLocale,
    })
    if (input.now && data.startsAt.getTime() !== current.startsAt.getTime() && isStartInPast(data.startsAt, input.now, current.timezone)) {
      throw new EventStartInPastError()
    }
    const [row] = await tx.update(event).set(data).where(eq(event.id, current.id)).returning()
    return row!
  })
}

/** `concept` to `ongoing` any time; back to `concept` only while the event has no assignments. Archiving is separate. */
export async function setEventStatus(
  deps: Deps,
  input: { eventId: string, status: string },
): Promise<Event> {
  const status: EventStatus = parseOrThrow(eventStatusInputSchema, input.status)
  return deps.db.transaction(async (tx) => {
    const current = await loadEventForUpdate(tx, input.eventId)
    assertEventWritable(current)
    if (current.status === status) {
      return current
    }
    if (status === EVENT_STATUS.CONCEPT) {
      const assignments = await countAssignmentsForEvent(tx, current.id)
      if (assignments > 0) {
        throw new EventHasAssignmentsError(assignments)
      }
    }
    const [row] = await tx.update(event).set({ status }).where(eq(event.id, current.id)).returning()
    return row!
  })
}

/** The events the person is a member of, newest start first. */
export async function listEventsForPerson(deps: Deps, personId: string): Promise<EventForMember[]> {
  const rows = await deps.db
    .select({ event, isManager: membership.isManager, isOwner: membership.isOwner })
    .from(membership)
    .innerJoin(event, eq(event.id, membership.eventId))
    .where(eq(membership.personId, personId))
    .orderBy(desc(event.startsAt), desc(event.id))
  return rows.map(r => ({ ...r.event, isManager: r.isManager, isOwner: r.isOwner }))
}

/** Unknown event and "not a member" look the same (`EventNotFoundError`), so nothing leaks. */
export async function getEventForMember(
  deps: Deps,
  input: { eventId: string, personId: string },
): Promise<EventForMember> {
  const [row] = await deps.db
    .select({ event, isManager: membership.isManager, isOwner: membership.isOwner })
    .from(membership)
    .innerJoin(event, eq(event.id, membership.eventId))
    .where(and(eq(membership.eventId, input.eventId), eq(membership.personId, input.personId)))
    .limit(1)
  if (!row) {
    throw new EventNotFoundError(input.eventId)
  }
  return { ...row.event, isManager: row.isManager, isOwner: row.isOwner }
}
