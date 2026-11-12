import { eq } from 'drizzle-orm'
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
  assignPerson,
  EventNotOngoingError,
  movePerson,
  NotManagerError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  OverstaffingNeedsConfirmation,
  removePerson,
} from '#modules/assignments'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`)
const RUNNING = utc('11:00') // inside the slot 10:00-12:00
const deps = (now: Date = RUNNING) => ({ db, clock: () => now })

const logsOf = (eventId: string) => db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId))
const assignmentsOf = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId))

async function setup(required = 2) {
  const event = await createEvent(db)
  const slot = await createSlot(db, { eventId: event.id, name: 'Frueh', startsAt: utc('10:00'), endsAt: utc('12:00') })
  const bar = await createStation(db, { eventId: event.id, name: 'Bar' })
  const kasse = await createStation(db, { eventId: event.id, name: 'Kasse' })
  for (const s of [bar, kasse]) {
    await createStationSlot(db, { eventId: event.id, stationId: s.id, slotId: slot.id, required })
  }
  const manager = await createMember(db, event, { isManager: true })
  const owner = await createMember(db, event, { isOwner: true })
  const plain = await createMember(db, event)
  return { event, slot, bar, kasse, manager, owner, plain }
}

describe('manager paths in a running slot', () => {
  it('assign, move and remove after slot start succeed, log rows carry the manager author', async () => {
    const { event, slot, bar, kasse, manager, plain } = await setup()
    const base = { eventId: event.id, slotId: slot.id, personId: plain.id, actorId: manager.id }

    const assigned = await assignPerson(deps(), { ...base, stationId: bar.id })
    expect(assigned.assignment).toMatchObject({ personId: plain.id, stationId: bar.id })
    const moved = await movePerson(deps(), { ...base, stationId: kasse.id })
    expect(moved.assignment.stationId).toBe(kasse.id)
    const removed = await removePerson(deps(), base)
    expect(removed.assignment).toMatchObject({ personId: plain.id, stationId: kasse.id })

    expect(await assignmentsOf(event.id)).toHaveLength(0)
    const logs = (await logsOf(event.id)).sort((a, b) => a.id.localeCompare(b.id))
    expect(logs).toHaveLength(3)
    const byAction = Object.fromEntries(logs.map(l => [l.action, l]))
    expect(byAction[ASSIGNMENT_ACTION.ASSIGNED_BY_MANAGER]).toMatchObject({ authorId: manager.id, personId: plain.id, stationId: bar.id, previousStationId: null })
    expect(byAction[ASSIGNMENT_ACTION.MOVED_BY_MANAGER]).toMatchObject({ authorId: manager.id, stationId: kasse.id, previousStationId: bar.id })
    expect(byAction[ASSIGNMENT_ACTION.REMOVED_BY_MANAGER]).toMatchObject({ authorId: manager.id, stationId: null, previousStationId: kasse.id })
  })

  it('works in a past slot too', async () => {
    const { event, slot, bar, manager, plain } = await setup()
    await expect(assignPerson(deps(utc('20:00')), {
      eventId: event.id, slotId: slot.id, stationId: bar.id, personId: plain.id, actorId: manager.id,
    })).resolves.toBeDefined()
  })

  it('an owner works like a manager', async () => {
    const { event, slot, bar, kasse, owner, plain } = await setup()
    const base = { eventId: event.id, slotId: slot.id, personId: plain.id, actorId: owner.id }
    await assignPerson(deps(), { ...base, stationId: bar.id })
    await movePerson(deps(), { ...base, stationId: kasse.id })
    await removePerson(deps(), base)
    expect(await logsOf(event.id)).toHaveLength(3)
  })

  it('a plain member, a non-member and a member of another event throw NotManagerError, nothing changes', async () => {
    const { event, slot, bar, plain } = await setup()
    const target = await createMember(db, event)
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: target.id, stationId: bar.id })
    const otherEvent = await createEvent(db)
    const foreignManager = await createMember(db, otherEvent, { isManager: true })
    const stranger = await createPerson(db)
    for (const actorId of [plain.id, stranger.id, foreignManager.id]) {
      const base = { eventId: event.id, slotId: slot.id, actorId }
      await expect(assignPerson(deps(), { ...base, stationId: bar.id, personId: plain.id })).rejects.toBeInstanceOf(NotManagerError)
      await expect(movePerson(deps(), { ...base, stationId: bar.id, personId: target.id })).rejects.toBeInstanceOf(NotManagerError)
      await expect(removePerson(deps(), { ...base, personId: target.id })).rejects.toBeInstanceOf(NotManagerError)
    }
    expect(await assignmentsOf(event.id)).toHaveLength(1)
    expect(await logsOf(event.id)).toHaveLength(0)
  })
})

describe('overstaffing', () => {
  it('a full station needs confirmation; with it the count exceeds required', async () => {
    const { event, slot, bar, manager } = await setup(1)
    const [a, b, c] = [await createMember(db, event), await createMember(db, event), await createMember(db, event)]
    const base = { eventId: event.id, slotId: slot.id, stationId: bar.id, actorId: manager.id }
    await assignPerson(deps(), { ...base, personId: a.id })

    const err = await assignPerson(deps(), { ...base, personId: b.id }).catch(e => e)
    expect(err).toBeInstanceOf(OverstaffingNeedsConfirmation)
    expect(err).toMatchObject({ required: 1, current: 1, resulting: 2 })
    await expect(assignPerson(deps(), { ...base, personId: b.id, confirmOverstaffing: false }))
      .rejects.toBeInstanceOf(OverstaffingNeedsConfirmation)
    expect(await assignmentsOf(event.id)).toHaveLength(1)

    const ok = await assignPerson(deps(), { ...base, personId: b.id, confirmOverstaffing: true })
    expect(ok.changes).toEqual([{ stationId: bar.id, slotId: slot.id, required: 1, countAfter: 2, belowRequired: false }])
    // no hard maximum
    await assignPerson(deps(), { ...base, personId: c.id, confirmOverstaffing: true })
    expect(await assignmentsOf(event.id)).toHaveLength(3)
  })

  it('movePerson onto a full station needs confirmation too', async () => {
    const { event, slot, bar, kasse, manager } = await setup(1)
    const [a, b] = [await createMember(db, event), await createMember(db, event)]
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: a.id, stationId: bar.id })
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: b.id, stationId: kasse.id })
    const input = { eventId: event.id, slotId: slot.id, stationId: bar.id, personId: b.id, actorId: manager.id }
    await expect(movePerson(deps(), input)).rejects.toMatchObject({ required: 1, current: 1, resulting: 2 })
    await expect(movePerson(deps(), { ...input, confirmOverstaffing: true })).resolves.toMatchObject({ assignment: { stationId: bar.id } })
  })

  it('the floater needs no confirmation (assign and move)', async () => {
    const { event, slot, bar, manager } = await setup()
    const floater = await createFloaterStation(db, { eventId: event.id })
    const [a, b] = [await createMember(db, event), await createMember(db, event)]
    const base = { eventId: event.id, slotId: slot.id, actorId: manager.id }
    await assignPerson(deps(), { ...base, stationId: floater.id, personId: a.id })
    await assignPerson(deps(), { ...base, stationId: floater.id, personId: b.id })
    await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: manager.id, stationId: bar.id })
    await expect(movePerson(deps(), { ...base, stationId: floater.id, personId: manager.id })).resolves.toBeDefined()
    await expect(movePerson(deps(), { ...base, stationId: bar.id, personId: a.id })).resolves.toBeDefined()
  })
})

describe('rejections', () => {
  it('overlap names the conflicting slot and is not overridable', async () => {
    const { event, slot, bar, manager, plain } = await setup()
    const other = await createSlot(db, { eventId: event.id, name: 'Spaet', startsAt: utc('11:30'), endsAt: utc('13:00') })
    const kasse = await createStation(db, { eventId: event.id, name: 'Kasse2' })
    await createStationSlot(db, { eventId: event.id, stationId: kasse.id, slotId: other.id })
    await createAssignment(db, { eventId: event.id, slotId: other.id, personId: plain.id, stationId: kasse.id })
    const err = await assignPerson(deps(), {
      eventId: event.id, slotId: slot.id, stationId: bar.id, personId: plain.id, actorId: manager.id, confirmOverstaffing: true,
    }).catch(e => e)
    expect(err).toBeInstanceOf(OverlapError)
    expect(err.conflict).toMatchObject({ slotId: other.id, slotName: 'Spaet', stationName: 'Kasse2' })
  })

  it('a non-member target throws NotMemberError', async () => {
    const { event, slot, bar, manager } = await setup()
    const stranger = await createPerson(db)
    const base = { eventId: event.id, slotId: slot.id, personId: stranger.id, actorId: manager.id }
    await expect(assignPerson(deps(), { ...base, stationId: bar.id })).rejects.toBeInstanceOf(NotMemberError)
    await expect(movePerson(deps(), { ...base, stationId: bar.id })).rejects.toBeInstanceOf(NotMemberError)
    await expect(removePerson(deps(), base)).rejects.toBeInstanceOf(NotMemberError)
  })

  it.each([EVENT_STATUS.CONCEPT, EVENT_STATUS.ARCHIVED])('event in %s: everything throws EventNotOngoingError', async (status) => {
    const event = await createEvent(db, { status })
    const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
    const station = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id })
    const manager = await createMember(db, event, { isManager: true })
    const person = await createMember(db, event)
    const base = { eventId: event.id, slotId: slot.id, personId: person.id, actorId: manager.id }
    await expect(assignPerson(deps(), { ...base, stationId: station.id })).rejects.toBeInstanceOf(EventNotOngoingError)
    await expect(movePerson(deps(), { ...base, stationId: station.id })).rejects.toBeInstanceOf(EventNotOngoingError)
    await expect(removePerson(deps(), base)).rejects.toBeInstanceOf(EventNotOngoingError)
  })

  it('NotSignedUp / AlreadySignedUp cases log nothing', async () => {
    const { event, slot, bar, kasse, manager, plain } = await setup()
    const base = { eventId: event.id, slotId: slot.id, personId: plain.id, actorId: manager.id }
    await expect(removePerson(deps(), base)).rejects.toBeInstanceOf(NotSignedUpError)
    await expect(movePerson(deps(), { ...base, stationId: bar.id })).rejects.toBeInstanceOf(NotSignedUpError)
    await assignPerson(deps(), { ...base, stationId: bar.id })
    await expect(assignPerson(deps(), { ...base, stationId: kasse.id })).rejects.toBeInstanceOf(AlreadySignedUpError)
    await expect(movePerson(deps(), { ...base, stationId: bar.id })).rejects.toBeInstanceOf(AlreadySignedUpError)
    expect(await logsOf(event.id)).toHaveLength(1)
  })

  it('removal reports belowRequired when the station falls below required', async () => {
    const { event, slot, bar, manager } = await setup(2)
    const [a, b] = [await createMember(db, event), await createMember(db, event)]
    for (const p of [a, b]) {
      await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: p.id, stationId: bar.id })
    }
    const result = await removePerson(deps(), { eventId: event.id, slotId: slot.id, personId: a.id, actorId: manager.id })
    expect(result.assignment.personId).toBe(a.id)
    expect(result.changes).toEqual([{ stationId: bar.id, slotId: slot.id, required: 2, countAfter: 1, belowRequired: true }])
  })
})
