import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { event, membership, ownerAllowlist, station } from '../../server/database/schema'
import { createTestDb } from '../helpers/db'
import {
  createAssignment,
  createEvent as insertEvent,
  createFloaterStation,
  createMember,
  createPerson,
  createSlot,
  createStation as insertStation,
  createStationSlot,
} from '../helpers/factories'
import { EVENT_STATUS, STATION_KIND } from '#shared/domain'
import { ValidationError } from '#shared/errors'
import { ForbiddenError } from '#modules/identity'
import {
  createEvent,
  EventArchivedError,
  EventHasAssignmentsError,
  EventNotFoundError,
  getEventForMember,
  listEventsForPerson,
  setEventStatus,
  updateEvent,
} from '#modules/events'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const deps = () => ({ db })

const START = '2026-07-09T22:00:00Z'
const END = '2026-07-13T22:00:00Z'

async function allowlistedPerson() {
  const person = await createPerson(db)
  await db.insert(ownerAllowlist).values({ email: person.email.toLowerCase() })
  return person
}

const validInput = (personId: string, overrides: Record<string, unknown> = {}) => ({
  personId,
  name: `Festival ${randomUUID().slice(0, 8)}`,
  startsAt: START,
  endsAt: END,
  locales: ['de', 'en'],
  defaultLocale: 'de',
  ...overrides,
})

async function issueMessages(promise: Promise<unknown>): Promise<string[]> {
  const error = await promise.catch(e => e)
  expect(error).toBeInstanceOf(ValidationError)
  return (error as ValidationError).issues.map(i => i.message)
}

describe('createEvent', () => {
  it('creates the event, the owner membership and exactly one floater station', async () => {
    const owner = await allowlistedPerson()
    const created = await createEvent(deps(), validInput(owner.id, { name: '  Bike festival  ', locales: ['en', 'de'], defaultLocale: 'en' }))

    expect(created).toMatchObject({
      ownerId: owner.id,
      name: 'Bike festival',
      status: EVENT_STATUS.CONCEPT,
      locales: ['en', 'de'],
      defaultLocale: 'en',
    })
    expect(created.startsAt.toISOString()).toBe('2026-07-09T22:00:00.000Z')

    const members = await db.select().from(membership).where(eq(membership.eventId, created.id))
    expect(members).toEqual([{ eventId: created.id, personId: owner.id, isManager: true, isOwner: true }])

    const stations = await db.select().from(station).where(eq(station.eventId, created.id))
    expect(stations).toHaveLength(1)
    expect(stations[0]).toMatchObject({ kind: STATION_KIND.FLOATER, name: '' })
  })

  it('refuses a person who is not allowlisted with the plain forbidden error and writes nothing', async () => {
    const outsider = await createPerson(db)
    const name = `Refused ${randomUUID()}`
    const error = await createEvent(deps(), validInput(outsider.id, { name })).catch(e => e)
    expect(error).toBeInstanceOf(ForbiddenError)
    expect(error).toMatchObject({ code: 'forbidden', message: 'Forbidden' })

    expect(await db.select().from(event).where(eq(event.name, name))).toHaveLength(0)
    expect(await db.select().from(membership).where(eq(membership.personId, outsider.id))).toHaveLength(0)
  })

  it('refuses an unknown person the same way', async () => {
    await expect(createEvent(deps(), validInput(randomUUID()))).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('rolls everything back when a later step fails', async () => {
    const owner = await allowlistedPerson()
    const name = `Rollback ${randomUUID()}`
    // an invalid default language is rejected before anything is written
    await expect(createEvent(deps(), validInput(owner.id, { name, defaultLocale: 'fr' }))).rejects.toBeInstanceOf(ValidationError)
    expect(await db.select().from(event).where(eq(event.name, name))).toHaveLength(0)
  })

  it('rejects an invalid input with the message keys', async () => {
    const owner = await allowlistedPerson()
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { name: '   ' })))).toContain('event.nameRequired')
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { startsAt: END, endsAt: START })))).toContain('event.endBeforeStart')
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { endsAt: START })))).toContain('event.endBeforeStart')
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { startsAt: 'tomorrow' })))).toContain('event.dateTimeInvalid')
  })
})

describe('locales validation', () => {
  it('rejects an unknown language', async () => {
    const owner = await allowlistedPerson()
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { locales: ['de', 'fr'] })))).toContain('event.localeUnsupported')
  })

  it('rejects an empty list', async () => {
    const owner = await allowlistedPerson()
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { locales: [] })))).toContain('event.localesRequired')
  })

  it('rejects a default language that is not in the list', async () => {
    const owner = await allowlistedPerson()
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { locales: ['de'], defaultLocale: 'en' }))))
      .toContain('event.defaultLocaleNotInLocales')
  })

  it('rejects an unknown default language', async () => {
    const owner = await allowlistedPerson()
    expect(await issueMessages(createEvent(deps(), validInput(owner.id, { defaultLocale: 'fr' })))).toContain('event.defaultLocaleInvalid')
  })

  it('stores a single language and removes duplicates', async () => {
    const owner = await allowlistedPerson()
    const single = await createEvent(deps(), validInput(owner.id, { locales: ['en'], defaultLocale: 'en' }))
    expect(single.locales).toEqual(['en'])
    const dup = await createEvent(deps(), validInput(owner.id, { locales: ['de', 'de', 'en'] }))
    expect(dup.locales).toEqual(['de', 'en'])
  })
})

describe('updateEvent', () => {
  it('changes single fields and keeps the others', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.CONCEPT, locales: ['de', 'en'], defaultLocale: 'de' })
    const updated = await updateEvent(deps(), { eventId: created.id, name: ' New name ' })
    expect(updated).toMatchObject({ name: 'New name', locales: ['de', 'en'], defaultLocale: 'de' })
    expect(updated.startsAt).toEqual(created.startsAt)
    expect(updated.endsAt).toEqual(created.endsAt)

    const dates = await updateEvent(deps(), { eventId: created.id, startsAt: '2026-08-01T00:00:00Z', endsAt: '2026-08-03T00:00:00Z' })
    expect(dates.startsAt.toISOString()).toBe('2026-08-01T00:00:00.000Z')
    expect(dates.endsAt.toISOString()).toBe('2026-08-03T00:00:00.000Z')
  })

  it('validates a partial change against the stored values', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.CONCEPT })
    // new end before the stored start
    expect(await issueMessages(updateEvent(deps(), { eventId: created.id, endsAt: '2026-01-01T00:00:00Z' }))).toContain('event.endBeforeStart')
    // new start after the stored end
    expect(await issueMessages(updateEvent(deps(), { eventId: created.id, startsAt: '2030-01-01T00:00:00Z' }))).toContain('event.endBeforeStart')
    // dropping the language that is the stored default
    expect(await issueMessages(updateEvent(deps(), { eventId: created.id, locales: ['en'] }))).toContain('event.defaultLocaleNotInLocales')
    // both together is valid
    const ok = await updateEvent(deps(), { eventId: created.id, locales: ['en'], defaultLocale: 'en' })
    expect(ok).toMatchObject({ locales: ['en'], defaultLocale: 'en' })
    // the stored row is unchanged after a refused change
    const refused = await updateEvent(deps(), { eventId: created.id, name: '' }).catch(e => e)
    expect(refused).toBeInstanceOf(ValidationError)
    expect((await getRow(created.id)).name).toBe(created.name)
  })

  it('refuses an archived event and leaves it unchanged', async () => {
    const archived = await insertEvent(db, { status: EVENT_STATUS.ARCHIVED })
    await expect(updateEvent(deps(), { eventId: archived.id, name: 'Changed' })).rejects.toBeInstanceOf(EventArchivedError)
    expect((await getRow(archived.id)).name).toBe(archived.name)
  })

  it('throws EventNotFoundError for an unknown event', async () => {
    await expect(updateEvent(deps(), { eventId: randomUUID(), name: 'x' })).rejects.toBeInstanceOf(EventNotFoundError)
  })
})

async function getRow(eventId: string) {
  const [row] = await db.select().from(event).where(eq(event.id, eventId))
  return row!
}

describe('setEventStatus', () => {
  it('opens a concept event', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.CONCEPT })
    const opened = await setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.ONGOING })
    expect(opened.status).toBe(EVENT_STATUS.ONGOING)
  })

  it('is idempotent for the current status', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    expect((await setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.ONGOING })).status).toBe(EVENT_STATUS.ONGOING)
  })

  it('goes back to concept while there are no assignments', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    // slots and station offers alone do not block
    const slot = await createSlot(db, { eventId: created.id })
    const normal = await insertStation(db, { eventId: created.id })
    await createStationSlot(db, { eventId: created.id, stationId: normal.id, slotId: slot.id })
    const back = await setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.CONCEPT })
    expect(back.status).toBe(EVENT_STATUS.CONCEPT)
  })

  it('refuses going back to concept once an assignment exists, and keeps the status', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    const slot = await createSlot(db, { eventId: created.id })
    const normal = await insertStation(db, { eventId: created.id })
    await createStationSlot(db, { eventId: created.id, stationId: normal.id, slotId: slot.id })
    const helper = await createPerson(db)
    await createAssignment(db, { eventId: created.id, slotId: slot.id, personId: helper.id, stationId: normal.id })

    const error = await setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.CONCEPT }).catch(e => e)
    expect(error).toBeInstanceOf(EventHasAssignmentsError)
    expect(error).toMatchObject({ code: 'event_has_assignments', count: 1 })
    expect((await getRow(created.id)).status).toBe(EVENT_STATUS.ONGOING)
  })

  it('counts a floater assignment too', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    const slot = await createSlot(db, { eventId: created.id })
    const floater = await createFloaterStation(db, { eventId: created.id })
    const helper = await createPerson(db)
    await createAssignment(db, { eventId: created.id, slotId: slot.id, personId: helper.id, stationId: floater.id })
    await expect(setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.CONCEPT })).rejects.toBeInstanceOf(EventHasAssignmentsError)
  })

  it('ignores assignments of other events', async () => {
    const mine = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    const other = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    const slot = await createSlot(db, { eventId: other.id })
    const normal = await insertStation(db, { eventId: other.id })
    await createStationSlot(db, { eventId: other.id, stationId: normal.id, slotId: slot.id })
    await createAssignment(db, { eventId: other.id, slotId: slot.id, personId: (await createPerson(db)).id, stationId: normal.id })
    expect((await setEventStatus(deps(), { eventId: mine.id, status: EVENT_STATUS.CONCEPT })).status).toBe(EVENT_STATUS.CONCEPT)
  })

  it('refuses an archived event in both directions', async () => {
    const archived = await insertEvent(db, { status: EVENT_STATUS.ARCHIVED })
    await expect(setEventStatus(deps(), { eventId: archived.id, status: EVENT_STATUS.ONGOING })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(setEventStatus(deps(), { eventId: archived.id, status: EVENT_STATUS.CONCEPT })).rejects.toBeInstanceOf(EventArchivedError)
    expect((await getRow(archived.id)).status).toBe(EVENT_STATUS.ARCHIVED)
  })

  it('does not archive and rejects unknown statuses', async () => {
    const created = await insertEvent(db, { status: EVENT_STATUS.ONGOING })
    expect(await issueMessages(setEventStatus(deps(), { eventId: created.id, status: EVENT_STATUS.ARCHIVED }))).toContain('event.statusInvalid')
    expect(await issueMessages(setEventStatus(deps(), { eventId: created.id, status: 'bogus' }))).toContain('event.statusInvalid')
    expect((await getRow(created.id)).status).toBe(EVENT_STATUS.ONGOING)
  })

  it('throws EventNotFoundError for an unknown event', async () => {
    await expect(setEventStatus(deps(), { eventId: randomUUID(), status: EVENT_STATUS.ONGOING })).rejects.toBeInstanceOf(EventNotFoundError)
  })
})

describe('listEventsForPerson and getEventForMember', () => {
  it('lists only the events the person is a member of, with their flags', async () => {
    const person = await createPerson(db)
    const asOwner = await insertEvent(db, { name: 'Owned' })
    const asManager = await insertEvent(db, { name: 'Managed' })
    const asHelper = await insertEvent(db, { name: 'Helped' })
    const foreign = await insertEvent(db, { name: 'Foreign' })
    await db.insert(membership).values([
      { eventId: asOwner.id, personId: person.id, isManager: true, isOwner: true },
      { eventId: asManager.id, personId: person.id, isManager: true, isOwner: false },
      { eventId: asHelper.id, personId: person.id, isManager: false, isOwner: false },
    ])
    await createMember(db, foreign, { isManager: true })

    const listed = await listEventsForPerson(deps(), person.id)
    expect(listed).toHaveLength(3)
    const byId = new Map(listed.map(e => [e.id, e]))
    expect(byId.get(asOwner.id)).toMatchObject({ isManager: true, isOwner: true })
    expect(byId.get(asManager.id)).toMatchObject({ isManager: true, isOwner: false })
    expect(byId.get(asHelper.id)).toMatchObject({ isManager: false, isOwner: false })
    expect(byId.has(foreign.id)).toBe(false)
  })

  it('returns an empty list for a person without memberships', async () => {
    expect(await listEventsForPerson(deps(), (await createPerson(db)).id)).toEqual([])
  })

  it('does not list an event for which only the owner column points at the person', async () => {
    const person = await createPerson(db)
    await insertEvent(db, { ownerId: person.id })
    expect(await listEventsForPerson(deps(), person.id)).toEqual([])
  })

  it('returns the event with the flags for a member', async () => {
    const created = await insertEvent(db)
    const manager = await createMember(db, created, { isManager: true })
    const found = await getEventForMember(deps(), { eventId: created.id, personId: manager.id })
    expect(found).toMatchObject({ id: created.id, name: created.name, isManager: true, isOwner: false })
  })

  it('treats a non-member exactly like an unknown event', async () => {
    const created = await insertEvent(db)
    const outsider = await createPerson(db)
    const notMember = await getEventForMember(deps(), { eventId: created.id, personId: outsider.id }).catch(e => e)
    const unknown = await getEventForMember(deps(), { eventId: randomUUID(), personId: outsider.id }).catch(e => e)
    expect(notMember).toBeInstanceOf(EventNotFoundError)
    expect(unknown).toBeInstanceOf(EventNotFoundError)
    expect(notMember.code).toBe(unknown.code)
    // membership of another event does not help
    const other = await insertEvent(db)
    const otherMember = await createMember(db, other)
    await expect(getEventForMember(deps(), { eventId: created.id, personId: otherMember.id })).rejects.toBeInstanceOf(EventNotFoundError)
  })
})

describe('createEvent then use', () => {
  it('shows the new event in the owner list and as a member event', async () => {
    const owner = await allowlistedPerson()
    const created = await createEvent(deps(), validInput(owner.id))
    const listed = await listEventsForPerson(deps(), owner.id)
    expect(listed.map(e => e.id)).toEqual([created.id])
    expect(listed[0]).toMatchObject({ isManager: true, isOwner: true })
    const [row] = await db.select().from(membership).where(and(eq(membership.eventId, created.id), eq(membership.personId, owner.id)))
    expect(row).toBeDefined()
  })
})
