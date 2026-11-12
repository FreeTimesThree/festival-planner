// Two managers fill the last free place with two different people at the same time.
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assignment } from '../../../server/database/schema'
import { createTestDb } from '../../helpers/db'
import { createEvent, createMember, createSlot, createStation, createStationSlot } from '../../helpers/factories'
import { assignPerson, OverstaffingNeedsConfirmation } from '#modules/assignments'

const POOL_SIZE = 6
const ROUNDS = 20
let db: ReturnType<typeof createTestDb>

beforeAll(async () => {
  db = createTestDb(POOL_SIZE)
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)))
})
afterAll(() => db.$client.end())

const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`)
const deps = () => ({ db, clock: () => utc('11:00') })

describe('concurrent manager assignments', () => {
  it('two managers, two people, one free place: exactly one succeeds, the other needs confirmation', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db)
      const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
      const station = await createStation(db, { eventId: event.id })
      await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id, required: 1 })
      const [m1, m2] = [await createMember(db, event, { isManager: true }), await createMember(db, event, { isManager: true })]
      const [p1, p2] = [await createMember(db, event), await createMember(db, event)]
      const base = { eventId: event.id, slotId: slot.id, stationId: station.id }

      const results = await Promise.allSettled([
        assignPerson(deps(), { ...base, personId: p1.id, actorId: m1.id }),
        assignPerson(deps(), { ...base, personId: p2.id, actorId: m2.id }),
      ])
      expect(results.filter(r => r.status === 'fulfilled'), `round ${round}`).toHaveLength(1)
      const rejected = results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []))
      expect(rejected[0], `round ${round}`).toBeInstanceOf(OverstaffingNeedsConfirmation)
      expect(rejected[0], `round ${round}`).toMatchObject({ required: 1, current: 1, resulting: 2 })
      expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id)), `round ${round}`).toHaveLength(1)
    }
  })
})
