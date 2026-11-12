// Own file because vi.mock applies to the whole file: insertAssignment is wrapped so that a single
// call can be made to fail after the locks were taken.
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { assignment, assignmentLog } from '../../../server/database/schema'
import { createTestDb } from '../../helpers/db'
import { createEvent, createMember, createSlot, createStation, createStationSlot } from '../../helpers/factories'
import * as outbound from '#modules/assignments/outbound'
import { signUp } from '#modules/assignments'

vi.mock('#modules/assignments/outbound', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#modules/assignments/outbound')>()
  return { ...actual, insertAssignment: vi.fn(actual.insertAssignment) }
})

let db: ReturnType<typeof createTestDb>
let other: ReturnType<typeof createTestDb>

beforeAll(() => {
  db = createTestDb()
  other = createTestDb()
})
afterAll(async () => {
  await db.$client.end()
  await other.$client.end()
})

const clock = () => new Date('2026-07-01T08:00:00Z')

/** Tries to lock a row from another connection without waiting; returns the PG error code or 'free'. */
async function probe(query: ReturnType<typeof sql>): Promise<string> {
  try {
    await other.execute(query)
    return 'free'
  }
  catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code ?? String(error)
  }
}

describe('transaction behaviour', () => {
  it('a failure after the locks rolls back: no assignment, no log, locks released', async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id, startsAt: new Date('2026-07-10T10:00:00Z') })
    const station = await createStation(db, { eventId: event.id })
    await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id, required: 1 })
    const person = await createMember(db, event)
    const input = { eventId: event.id, slotId: slot.id, stationId: station.id, personId: person.id }

    const locksSeen: string[] = []
    vi.mocked(outbound.insertAssignment).mockImplementationOnce(async () => {
      // Both locks are held by the service transaction at this point.
      locksSeen.push(await probe(sql`SELECT id FROM person WHERE id = ${person.id} FOR UPDATE NOWAIT`))
      locksSeen.push(await probe(sql`SELECT 1 FROM station_slot WHERE station_id = ${station.id} AND slot_id = ${slot.id} FOR UPDATE NOWAIT`))
      throw new Error('injected failure')
    })

    await expect(signUp({ db, clock }, input)).rejects.toThrow('injected failure')
    expect(locksSeen).toEqual(['55P03', '55P03']) // lock_not_available

    expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id))).toHaveLength(0)
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, event.id))).toHaveLength(0)

    // Locks are released: free for another connection, and a following sign-up succeeds.
    expect(await probe(sql`SELECT id FROM person WHERE id = ${person.id} FOR UPDATE NOWAIT`)).toBe('free')
    const result = await signUp({ db: other, clock }, input)
    expect(result.assignment).toMatchObject({ personId: person.id, stationId: station.id })
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, event.id))).toHaveLength(1)
  })
})
