import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assignment, assignmentLog } from '../../../server/database/schema'
import { createTestDb } from '../../helpers/db'
import {
  createAssignment,
  createEvent,
  createFloaterStation,
  createMember,
  createPerson,
  createSlot,
  createStation,
  createStationSlot,
} from '../../helpers/factories'
import { ASSIGNMENT_ACTION, EVENT_STATUS } from '#shared/domain'
import {
  AlreadySignedUpError,
  changeStation,
  EventNotOngoingError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  signUp,
  SlotNotFoundError,
  SlotStartedError,
  StationFullError,
  StationNotFoundError,
  StationNotInSlotError,
  withdraw,
} from '#modules/assignments'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

// Event window from the factories: 2026-07-09T22:00Z to 2026-07-13T22:00Z. The clock is well before.
const BEFORE = new Date('2026-07-01T08:00:00Z')
const deps = (now: Date = BEFORE) => ({ db, clock: () => now })
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`)

async function stationsAndSlot(required = 2) {
  const event = await createEvent(db)
  const slot = await createSlot(db, { eventId: event.id, name: 'Frueh', startsAt: utc('10:00'), endsAt: utc('12:00') })
  const station = await createStation(db, { eventId: event.id, name: 'Bar' })
  await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id, required })
  return { event, slot, station }
}

async function countAt(eventId: string, stationId: string, slotId: string) {
  const rows = await db.select().from(assignment).where(and(
    eq(assignment.eventId, eventId),
    eq(assignment.stationId, stationId),
    eq(assignment.slotId, slotId),
  ))
  return rows.length
}

const logsOf = (eventId: string) => db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId))
const assignmentsOf = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId))

describe('signUp', () => {
  it('third sign-up on a station needing 2 throws StationFullError, the station keeps exactly 2', async () => {
    const { event, slot, station } = await stationsAndSlot(2)
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)]
    const input = { eventId: event.id, slotId: slot.id, stationId: station.id }

    const first = await signUp(deps(), { ...input, personId: a.id })
    expect(first.assignment).toMatchObject({ personId: a.id, stationId: station.id, slotId: slot.id })
    expect(first.changes).toEqual([{ stationId: station.id, slotId: slot.id, required: 2, countAfter: 1, belowRequired: true }])
    const second = await signUp(deps(), { ...input, personId: b.id })
    expect(second.changes).toEqual([{ stationId: station.id, slotId: slot.id, required: 2, countAfter: 2, belowRequired: false }])

    const err = await signUp(deps(), { ...input, personId: c.id }).catch(e => e)
    expect(err).toBeInstanceOf(StationFullError)
    expect(err).toMatchObject({ code: 'station_full', required: 2, current: 2 })
    expect(await countAt(event.id, station.id, slot.id)).toBe(2)
  })

  it('overlap with slot A names slot A (name, time, station); a touching slot C succeeds', async () => {
    const event = await createEvent(db)
    const person = await createMember(db, event)
    const slotA = await createSlot(db, { eventId: event.id, name: 'Slot A', startsAt: utc('10:00'), endsAt: utc('12:00') })
    const slotB = await createSlot(db, { eventId: event.id, name: 'Slot B', startsAt: utc('11:00'), endsAt: utc('13:00') })
    const slotC = await createSlot(db, { eventId: event.id, name: 'Slot C', startsAt: utc('12:00'), endsAt: utc('14:00') })
    const bar = await createStation(db, { eventId: event.id, name: 'Bar' })
    const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' })
    for (const s of [slotA, slotB, slotC]) {
      await createStationSlot(db, { eventId: event.id, stationId: bar.id, slotId: s.id })
      await createStationSlot(db, { eventId: event.id, stationId: kasse.id, slotId: s.id })
    }

    await signUp(deps(), { eventId: event.id, slotId: slotA.id, stationId: bar.id, personId: person.id })
    const err = await signUp(deps(), { eventId: event.id, slotId: slotB.id, stationId: kasse.id, personId: person.id }).catch(e => e)
    expect(err).toBeInstanceOf(OverlapError)
    expect(err.conflict).toEqual({
      slotId: slotA.id,
      slotName: 'Slot A',
      startsAt: utc('10:00'),
      endsAt: utc('12:00'),
      stationId: bar.id,
      stationName: 'Bar',
    })

    await expect(signUp(deps(), { eventId: event.id, slotId: slotC.id, stationId: kasse.id, personId: person.id }))
      .resolves.toMatchObject({ assignment: { slotId: slotC.id, stationId: kasse.id } })
    expect(await assignmentsOf(event.id)).toHaveLength(2)
  })

  it('signing up twice for the same slot throws AlreadySignedUpError (same and different station)', async () => {
    const { event, slot, station } = await stationsAndSlot(5)
    const other = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: other.id, slotId: slot.id })
    const person = await createMember(db, event)
    await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id })

    await expect(signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id }))
      .rejects.toBeInstanceOf(AlreadySignedUpError)
    await expect(signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: other.id, personId: person.id }))
      .rejects.toMatchObject({ code: 'already_signed_up', stationId: station.id })
  })

  it('floater: no station_slot row and no capacity', async () => {
    const { event, slot } = await stationsAndSlot()
    const floater = await createFloaterStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    const result = await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: floater.id, personId: person.id })
    expect(result.assignment).toMatchObject({ stationId: floater.id })
    expect(result.changes).toEqual([])
  })

  it('a normal station not offered in the slot throws StationNotInSlotError', async () => {
    const { event, slot } = await stationsAndSlot()
    const elsewhere = await createStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    await expect(signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: elsewhere.id, personId: person.id }))
      .rejects.toBeInstanceOf(StationNotInSlotError)
  })

  it('unknown slot or station, or one of another event, throws the not-found errors', async () => {
    const { event, slot, station } = await stationsAndSlot()
    const other = await stationsAndSlot()
    const person = await createMember(db, event)
    const base = { eventId: event.id, personId: person.id }

    await expect(signUp(deps(), { ...base, slotId: randomUUID(), stationId: station.id }))
      .rejects.toMatchObject({ code: 'slot_not_found' })
    await expect(signUp(deps(), { ...base, slotId: other.slot.id, stationId: station.id }))
      .rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(signUp(deps(), { ...base, slotId: slot.id, stationId: randomUUID() }))
      .rejects.toMatchObject({ code: 'station_not_found' })
    await expect(signUp(deps(), { ...base, slotId: slot.id, stationId: other.station.id }))
      .rejects.toBeInstanceOf(StationNotFoundError)
    await expect(changeStation(deps(), { ...base, slotId: slot.id, stationId: other.station.id }))
      .rejects.toBeInstanceOf(StationNotFoundError)
    await expect(withdraw(deps(), { ...base, slotId: other.slot.id }))
      .rejects.toBeInstanceOf(SlotNotFoundError)
  })
})

describe('changeStation', () => {
  it('before the slot start: updates both counts and logs station_changed with previous_station_id', async () => {
    const { event, slot, station: bar } = await stationsAndSlot(2)
    const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' })
    await createStationSlot(db, { eventId: event.id, stationId: kasse.id, slotId: slot.id, required: 1 })
    const person = await createMember(db, event)
    await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: bar.id, personId: person.id })

    const result = await changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: kasse.id, personId: person.id })
    expect(result.assignment).toMatchObject({ stationId: kasse.id, personId: person.id })
    expect(await countAt(event.id, bar.id, slot.id)).toBe(0)
    expect(await countAt(event.id, kasse.id, slot.id)).toBe(1)
    const byStation = Object.fromEntries(result.changes.map(c => [c.stationId, c]))
    expect(result.changes).toHaveLength(2)
    expect(byStation[bar.id]).toEqual({ stationId: bar.id, slotId: slot.id, required: 2, countAfter: 0, belowRequired: true })
    expect(byStation[kasse.id]).toEqual({ stationId: kasse.id, slotId: slot.id, required: 1, countAfter: 1, belowRequired: false })

    const logs = await logsOf(event.id)
    const changed = logs.filter(l => l.action === ASSIGNMENT_ACTION.STATION_CHANGED)
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      slotId: slot.id,
      personId: person.id,
      stationId: kasse.id,
      previousStationId: bar.id,
      authorId: person.id,
    })
  })

  it('to and from the floater station', async () => {
    const { event, slot, station } = await stationsAndSlot(2)
    const floater = await createFloaterStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id })

    const toFloater = await changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: floater.id, personId: person.id })
    expect(toFloater.changes).toEqual([{ stationId: station.id, slotId: slot.id, required: 2, countAfter: 0, belowRequired: true }])
    const back = await changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id })
    expect(back.changes).toEqual([{ stationId: station.id, slotId: slot.id, required: 2, countAfter: 1, belowRequired: true }])
  })

  it('into a full station throws StationFullError; without assignment NotSignedUpError; same station AlreadySignedUpError', async () => {
    const { event, slot, station: full } = await stationsAndSlot(1)
    const other = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: other.id, slotId: slot.id })
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)]
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: a.id, stationId: full.id })
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: b.id, stationId: other.id })

    await expect(changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: full.id, personId: b.id }))
      .rejects.toBeInstanceOf(StationFullError)
    await expect(changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: other.id, personId: c.id }))
      .rejects.toBeInstanceOf(NotSignedUpError)
    await expect(changeStation(deps(), { eventId: event.id, slotId: slot.id, stationId: other.id, personId: b.id }))
      .rejects.toBeInstanceOf(AlreadySignedUpError)
    expect(await countAt(event.id, full.id, slot.id)).toBe(1)
    expect(await countAt(event.id, other.id, slot.id)).toBe(1)
  })
})

describe('withdraw', () => {
  it('deletes the assignment, keeps the log, reports the station falling below required', async () => {
    const { event, slot, station } = await stationsAndSlot(1)
    const person = await createMember(db, event)
    await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id })

    const result = await withdraw(deps(), { eventId: event.id, slotId: slot.id, personId: person.id })
    expect(result.assignment).toMatchObject({ personId: person.id, stationId: station.id })
    expect(result.changes).toEqual([{ stationId: station.id, slotId: slot.id, required: 1, countAfter: 0, belowRequired: true }])
    expect(await assignmentsOf(event.id)).toHaveLength(0)

    const logs = await logsOf(event.id)
    expect(logs.map(l => l.action).sort()).toEqual([ASSIGNMENT_ACTION.SIGNED_UP, ASSIGNMENT_ACTION.WITHDRAWN].sort())
    expect(logs.find(l => l.action === ASSIGNMENT_ACTION.WITHDRAWN)).toMatchObject({
      personId: person.id,
      slotId: slot.id,
      stationId: null,
      previousStationId: station.id,
      authorId: person.id,
    })
  })

  it('without assignment throws NotSignedUpError', async () => {
    const { event, slot } = await stationsAndSlot()
    const person = await createMember(db, event)
    await expect(withdraw(deps(), { eventId: event.id, slotId: slot.id, personId: person.id }))
      .rejects.toBeInstanceOf(NotSignedUpError)
  })
})

describe('slot start (helper rule)', () => {
  it.each([
    ['after the start', utc('10:30')],
    ['exactly at the start', utc('10:00')],
  ])('%s: signUp, changeStation and withdraw throw SlotStartedError', async (_label, now) => {
    const { event, slot, station } = await stationsAndSlot(5)
    const other = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: other.id, slotId: slot.id })
    const signedUp = await createMember(db, event)
    const fresh = await createMember(db, event)
    await signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: signedUp.id })
    const late = deps(now)

    await expect(signUp(late, { eventId: event.id, slotId: slot.id, stationId: station.id, personId: fresh.id }))
      .rejects.toBeInstanceOf(SlotStartedError)
    await expect(changeStation(late, { eventId: event.id, slotId: slot.id, stationId: other.id, personId: signedUp.id }))
      .rejects.toBeInstanceOf(SlotStartedError)
    await expect(withdraw(late, { eventId: event.id, slotId: slot.id, personId: signedUp.id }))
      .rejects.toBeInstanceOf(SlotStartedError)
    expect(await assignmentsOf(event.id)).toEqual([expect.objectContaining({ personId: signedUp.id, stationId: station.id })])
  })

  it('one millisecond before the start still succeeds', async () => {
    const { event, slot, station } = await stationsAndSlot()
    const person = await createMember(db, event)
    await expect(signUp(deps(new Date(utc('10:00').getTime() - 1)), {
      eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id,
    })).resolves.toBeDefined()
  })
})

describe('event status and membership', () => {
  it.each([EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED])('event in %s: all three throw EventNotOngoingError', async (status) => {
    const event = await createEvent(db, { status })
    const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
    const station = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id })
    const person = await createMember(db, event)
    const input = { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id }

    await expect(signUp(deps(), input)).rejects.toMatchObject({ code: 'event_not_ongoing', status })
    await expect(changeStation(deps(), input)).rejects.toBeInstanceOf(EventNotOngoingError)
    await expect(withdraw(deps(), input)).rejects.toBeInstanceOf(EventNotOngoingError)
  })

  it('a person without membership throws NotMemberError (also a member of another event)', async () => {
    const { event, slot, station } = await stationsAndSlot()
    const stranger = await createPerson(db)
    const otherEvent = await createEvent(db)
    const foreignMember = await createMember(db, otherEvent)
    for (const personId of [stranger.id, foreignMember.id]) {
      const input = { eventId: event.id, slotId: slot.id, stationId: station.id, personId }
      await expect(signUp(deps(), input)).rejects.toBeInstanceOf(NotMemberError)
      await expect(changeStation(deps(), input)).rejects.toBeInstanceOf(NotMemberError)
      await expect(withdraw(deps(), input)).rejects.toBeInstanceOf(NotMemberError)
    }
  })
})

describe('logging', () => {
  it('each successful operation writes exactly one log row with author and previous station', async () => {
    const { event, slot, station: bar } = await stationsAndSlot(3)
    const kasse = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: kasse.id, slotId: slot.id })
    const person = await createMember(db, event)
    const at = { eventId: event.id, slotId: slot.id, personId: person.id }

    await signUp(deps(), { ...at, stationId: bar.id })
    let logs = await logsOf(event.id)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      action: ASSIGNMENT_ACTION.SIGNED_UP, stationId: bar.id, previousStationId: null, authorId: person.id,
    })

    await changeStation(deps(), { ...at, stationId: kasse.id })
    logs = await logsOf(event.id)
    expect(logs).toHaveLength(2)
    expect(logs.find(l => l.action === ASSIGNMENT_ACTION.STATION_CHANGED)).toMatchObject({
      stationId: kasse.id, previousStationId: bar.id, authorId: person.id,
    })

    await withdraw(deps(), at)
    logs = await logsOf(event.id)
    expect(logs).toHaveLength(3)
    expect(logs.find(l => l.action === ASSIGNMENT_ACTION.WITHDRAWN)).toMatchObject({
      stationId: null, previousStationId: kasse.id, authorId: person.id,
    })
  })

  it('rejected operations write nothing', async () => {
    const { event, slot, station } = await stationsAndSlot(1)
    const other = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: other.id, slotId: slot.id, required: 1 })
    const notInSlot = await createStation(db, { eventId: event.id })
    const overlapping = await createSlot(db, { eventId: event.id, startsAt: utc('11:00'), endsAt: utc('13:00') })
    await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: overlapping.id })
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)]
    // Set up directly (no log rows): a on the full station, b on the other one, c in the overlapping slot.
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: a.id, stationId: station.id })
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: b.id, stationId: other.id })
    await createAssignment(db, { eventId: event.id, slotId: overlapping.id, personId: c.id, stationId: station.id })
    const stranger = await createPerson(db)
    const base = { eventId: event.id, slotId: slot.id }

    const attempts = [
      signUp(deps(), { ...base, stationId: station.id, personId: a.id }), // already signed up
      changeStation(deps(), { ...base, stationId: station.id, personId: b.id }), // full
      signUp(deps(), { ...base, stationId: other.id, personId: c.id }), // overlap (and full)
      signUp(deps(), { ...base, stationId: notInSlot.id, personId: c.id }), // not in slot
      withdraw(deps(), { ...base, personId: c.id }), // not signed up
      signUp(deps(), { ...base, stationId: station.id, personId: stranger.id }), // not member
      withdraw(deps(utc('10:00')), { ...base, personId: a.id }), // started
    ]
    const results = await Promise.allSettled(attempts)
    expect(results.every(r => r.status === 'rejected')).toBe(true)
    expect(await logsOf(event.id)).toHaveLength(0)
    expect(await assignmentsOf(event.id)).toHaveLength(3)
  })
})
