import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { assignment, slot as slotTable, stationSlot } from '../../server/database/schema'
import { createTestDb } from '../helpers/db'
import {
  createAssignment,
  createEvent,
  createMember,
  createSlot as insertSlot,
  createStation,
  createStationSlot,
} from '../helpers/factories'
import { EVENT_STATUS } from '#shared/domain'
import { ValidationError } from '#shared/errors'
import { PHASE } from '#shared/time'
import { SlotNotFoundError } from '#modules/assignments'
import { EventArchivedError } from '#modules/events'
import {
  createSlot,
  deleteSlot,
  listSlotsWithPhase,
  SlotChangeConflictError,
  SlotHasAssignmentsError,
  updateSlot,
} from '#modules/slots'

let db: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
})
afterAll(() => db.$client.end())

const deps = () => ({ db })
const HOUR = 3_600_000
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * HOUR)

/** A person signed up for a fresh slot of the event at the given hour offsets. */
async function signedUp(eventRef: { id: string }, st: { id: string }, person: { id: string }, from: Date, hours: number, length = 1) {
  const s = await insertSlot(db, { eventId: eventRef.id, startsAt: at(from, hours), endsAt: at(from, hours + length) })
  await createStationSlot(db, { eventId: eventRef.id, stationId: st.id, slotId: s.id })
  await createAssignment(db, { eventId: eventRef.id, slotId: s.id, personId: person.id, stationId: st.id })
  return s
}

describe('slots', () => {
  it('creates, updates and lists slots ordered by start', async () => {
    const event = await createEvent(db)
    const late = await createSlot(deps(), { eventId: event.id, name: ' Late ', startsAt: at(event.startsAt, 5), endsAt: at(event.startsAt, 6).toISOString() })
    const early = await createSlot(deps(), { eventId: event.id, name: 'Early', startsAt: at(event.startsAt, 1).toISOString(), endsAt: at(event.startsAt, 2) })
    expect(late.name).toBe('Late')
    const renamed = await updateSlot(deps(), { eventId: event.id, slotId: late.id, name: 'Later' })
    expect(renamed).toMatchObject({ name: 'Later', startsAt: late.startsAt })
    const moved = await updateSlot(deps(), { eventId: event.id, slotId: late.id, startsAt: at(event.startsAt, 4) })
    expect(moved.startsAt).toEqual(at(event.startsAt, 4))
    expect((await listSlotsWithPhase(db, event.id)).map(s => s.id)).toEqual([early.id, late.id])
  })

  it('rejects end equal to or before start with ValidationError', async () => {
    const event = await createEvent(db)
    const t = event.startsAt
    await expect(createSlot(deps(), { eventId: event.id, name: 'x', startsAt: t, endsAt: t })).rejects.toBeInstanceOf(ValidationError)
    await expect(createSlot(deps(), { eventId: event.id, name: 'x', startsAt: at(t, 2), endsAt: at(t, 1) })).rejects.toBeInstanceOf(ValidationError)
    const s = await createSlot(deps(), { eventId: event.id, name: 'x', startsAt: at(t, 2), endsAt: at(t, 3) })
    // partial updates are validated against the stored values
    const err = await updateSlot(deps(), { eventId: event.id, slotId: s.id, endsAt: at(t, 2) }).catch(e => e)
    expect(err).toBeInstanceOf(ValidationError)
    expect(err.issues[0]).toMatchObject({ message: 'slot.endBeforeStart', path: ['endsAt'] })
    await expect(updateSlot(deps(), { eventId: event.id, slotId: s.id, startsAt: at(t, 4) })).rejects.toBeInstanceOf(ValidationError)
    await expect(updateSlot(deps(), { eventId: event.id, slotId: s.id, name: ' ' })).rejects.toBeInstanceOf(ValidationError)
    // the database check holds as well
    await expect(db.insert(slotTable).values({ eventId: event.id, name: 'x', startsAt: t, endsAt: t })).rejects.toMatchObject({ cause: { code: '23514' } })
  })

  it('derives the phase: setup before, event inside, teardown after', async () => {
    const event = await createEvent(db)
    const setup = await createSlot(deps(), { eventId: event.id, name: 'S', startsAt: at(event.startsAt, -3), endsAt: at(event.startsAt, -2) })
    const inside = await createSlot(deps(), { eventId: event.id, name: 'E', startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2) })
    const tear = await createSlot(deps(), { eventId: event.id, name: 'T', startsAt: at(event.endsAt, 1), endsAt: at(event.endsAt, 2) })
    const list = await listSlotsWithPhase(db, event.id)
    expect(list.map(s => [s.id, s.phase])).toEqual([[setup.id, PHASE.SETUP], [inside.id, PHASE.EVENT], [tear.id, PHASE.TEARDOWN]])
  })

  it('time shift creating an overlap throws SlotChangeConflictError and changes nothing', async () => {
    const event = await createEvent(db)
    const st = await createStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    const a = await signedUp(event, st, person, event.startsAt, 1)
    const b = await signedUp(event, st, person, event.startsAt, 3)
    const err = await updateSlot(deps(), { eventId: event.id, slotId: b.id, name: 'Renamed', startsAt: at(event.startsAt, 1.5), endsAt: at(event.startsAt, 3) }).catch(e => e)
    expect(err).toBeInstanceOf(SlotChangeConflictError)
    expect(err.conflicts).toHaveLength(1)
    expect(err.conflicts[0].personId).toBe(person.id)
    expect(err.conflicts[0].conflict.slotId).toBe(a.id)
    const [stored] = await db.select().from(slotTable).where(eq(slotTable.id, b.id))
    expect(stored).toMatchObject({ name: b.name, startsAt: b.startsAt, endsAt: b.endsAt })

    // renaming never conflicts; a non-overlapping shift is fine with helpers signed up
    await updateSlot(deps(), { eventId: event.id, slotId: b.id, name: 'Renamed' })
    const shifted = await updateSlot(deps(), { eventId: event.id, slotId: b.id, startsAt: at(event.startsAt, 5), endsAt: at(event.startsAt, 6) })
    expect(shifted.startsAt).toEqual(at(event.startsAt, 5))
  })

  it('deleteSlot is rejected while assigned and cascades station slots afterwards', async () => {
    const event = await createEvent(db)
    const st = await createStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    const s = await signedUp(event, st, person, event.startsAt, 1)
    const err = await deleteSlot(deps(), { eventId: event.id, slotId: s.id }).catch(e => e)
    expect(err).toBeInstanceOf(SlotHasAssignmentsError)
    expect(err.count).toBe(1)
    await db.delete(assignment).where(eq(assignment.slotId, s.id))
    await deleteSlot(deps(), { eventId: event.id, slotId: s.id })
    expect(await db.select().from(slotTable).where(eq(slotTable.id, s.id))).toHaveLength(0)
    expect(await db.select().from(stationSlot).where(eq(stationSlot.slotId, s.id))).toHaveLength(0)
  })

  it('rejects slot or event mismatch as not found', async () => {
    const event = await createEvent(db)
    const other = await createEvent(db)
    const foreign = await insertSlot(db, { eventId: other.id })
    await expect(updateSlot(deps(), { eventId: event.id, slotId: foreign.id, name: 'x' })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(deleteSlot(deps(), { eventId: event.id, slotId: foreign.id })).rejects.toBeInstanceOf(SlotNotFoundError)
    await expect(deleteSlot(deps(), { eventId: event.id, slotId: crypto.randomUUID() })).rejects.toBeInstanceOf(SlotNotFoundError)
    expect(await db.select().from(slotTable).where(eq(slotTable.id, foreign.id))).toHaveLength(1)
  })

  it('every write on an archived event throws EventArchivedError', async () => {
    const event = await createEvent(db, { status: EVENT_STATUS.ARCHIVED })
    const s = await insertSlot(db, { eventId: event.id })
    await expect(createSlot(deps(), { eventId: event.id, name: 'x', startsAt: at(event.startsAt, 1), endsAt: at(event.startsAt, 2) })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(updateSlot(deps(), { eventId: event.id, slotId: s.id, name: 'y' })).rejects.toBeInstanceOf(EventArchivedError)
    await expect(deleteSlot(deps(), { eventId: event.id, slotId: s.id })).rejects.toBeInstanceOf(EventArchivedError)
    expect(await listSlotsWithPhase(db, event.id)).toHaveLength(1)
  })

  it('the slot row lock blocks a concurrent assignment insert until commit', async () => {
    const event = await createEvent(db)
    const st = await createStation(db, { eventId: event.id })
    const person = await createMember(db, event)
    const s = await insertSlot(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: st.id, slotId: s.id })
    let insertDone = false
    let pending!: Promise<unknown>
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from slot where id = ${s.id} for update`)
      pending = createAssignment(db, { eventId: event.id, slotId: s.id, personId: person.id, stationId: st.id }).then(() => (insertDone = true))
      await new Promise(resolve => setTimeout(resolve, 400))
      expect(insertDone).toBe(false)
    })
    await pending
    expect(insertDone).toBe(true)
  })
})
