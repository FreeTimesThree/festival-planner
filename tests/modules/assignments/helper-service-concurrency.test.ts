// Concurrency with real connections: every call below runs in its own transaction on its own pooled
// connection, all started at once. Each scenario repeats ROUNDS times, each round with a fresh event.
// Pool size: 15 per time-zone project (2 projects run in parallel -> 30 connections at most).
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assignment, assignmentLog } from '../../../server/database/schema'
import { createTestDb } from '../../helpers/db'
import {
  createAssignment,
  createEvent,
  createFloaterStation,
  createMember,
  createSlot,
  createStation,
  createStationSlot,
} from '../../helpers/factories'
import { changeStation, OverlapError, signUp, StationFullError } from '#modules/assignments'

const POOL_SIZE = 15
const ROUNDS = 20

let db: ReturnType<typeof createTestDb>

beforeAll(async () => {
  db = createTestDb(POOL_SIZE)
  // Open all connections up front so that the rounds really run in parallel.
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)))
})
afterAll(() => db.$client.end())

const clock = () => new Date('2026-07-01T08:00:00Z')
const deps = () => ({ db, clock })
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`)

const assignmentsOf = (eventId: string) => db.select().from(assignment).where(eq(assignment.eventId, eventId))
const logsOf = (eventId: string) => db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId))

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: not finished within ${ms} ms (deadlock?)`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function rejectionsOf(results: PromiseSettledResult<unknown>[]): unknown[] {
  return results.flatMap(r => (r.status === 'rejected' ? [r.reason] : []))
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Two full stations of one place each in one slot; X sits on the lower station id, Y on the higher. */
async function swapSetup() {
  const event = await createEvent(db)
  const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
  const [first, second] = [await createStation(db, { eventId: event.id }), await createStation(db, { eventId: event.id })]
  const [lower, higher] = [first.id, second.id].sort() as [string, string]
  for (const stationId of [lower, higher]) {
    await createStationSlot(db, { eventId: event.id, stationId, slotId: slot.id, required: 1 })
  }
  const x = await createMember(db, event)
  const y = await createMember(db, event)
  await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: x.id, stationId: lower })
  await createAssignment(db, { eventId: event.id, slotId: slot.id, personId: y.id, stationId: higher })
  const base = { eventId: event.id, slotId: slot.id }
  return {
    eventId: event.id,
    slotId: slot.id,
    lower,
    higher,
    x: x.id,
    y: y.id,
    moveX: () => changeStation(deps(), { ...base, stationId: higher, personId: x.id }),
    moveY: () => changeStation(deps(), { ...base, stationId: lower, personId: y.id }),
  }
}

/** Rejections only as StationFullError; nobody lost or duplicated; the end state matches each outcome. */
async function expectSwapConsistent(
  swap: Awaited<ReturnType<typeof swapSetup>>,
  results: PromiseSettledResult<unknown>[],
  label: string,
) {
  for (const reason of rejectionsOf(results)) {
    expect(reason, label).toBeInstanceOf(StationFullError)
  }
  const rows = await assignmentsOf(swap.eventId)
  const where = Object.fromEntries(rows.map(r => [r.personId, r.stationId]))
  expect(rows, label).toHaveLength(2)
  expect(Object.keys(where).sort(), label).toEqual([swap.x, swap.y].sort())
  expect(new Set(rows.map(r => r.stationId)).size, label).toBe(2)
  expect(where[swap.x], label).toBe(results[0]?.status === 'fulfilled' ? swap.higher : swap.lower)
  expect(where[swap.y], label).toBe(results[1]?.status === 'fulfilled' ? swap.lower : swap.higher)
  const succeeded = results.filter(r => r.status === 'fulfilled').length
  expect(await logsOf(swap.eventId), label).toHaveLength(succeeded)
}

describe('concurrent helper operations', () => {
  it('(a) 10 parallel sign-ups for a station needing 3: exactly 3 succeed, 7 StationFullError', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db)
      const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
      const station = await createStation(db, { eventId: event.id })
      await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: slot.id, required: 3 })
      const people = await Promise.all(Array.from({ length: 10 }, () => createMember(db, event)))

      const results = await withTimeout(Promise.allSettled(people.map(p =>
        signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: station.id, personId: p.id }),
      )), 5_000, `round ${round}`)

      const ok = results.filter(r => r.status === 'fulfilled')
      const rejected = rejectionsOf(results)
      expect(ok, `round ${round}`).toHaveLength(3)
      expect(rejected, `round ${round}`).toHaveLength(7)
      for (const reason of rejected) {
        expect(reason, `round ${round}`).toBeInstanceOf(StationFullError)
      }
      const rows = await db.select().from(assignment).where(and(
        eq(assignment.eventId, event.id),
        eq(assignment.stationId, station.id),
        eq(assignment.slotId, slot.id),
      ))
      expect(rows, `round ${round}`).toHaveLength(3)
      expect(await logsOf(event.id), `round ${round}`).toHaveLength(3)
      // countAfter values of the winners are 1, 2, 3 in some order (each saw the previous commit).
      const counts = ok.map(r => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof signUp>>>).value.changes[0]?.countAfter)
      expect(counts.sort(), `round ${round}`).toEqual([1, 2, 3])
    }
  })

  it('(b) the same person into two overlapping slots at once: exactly one wins, the other OverlapError', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createEvent(db)
      const person = await createMember(db, event)
      const slotA = await createSlot(db, { eventId: event.id, name: 'A', startsAt: utc('10:00'), endsAt: utc('12:00') })
      const slotB = await createSlot(db, { eventId: event.id, name: 'B', startsAt: utc('11:00'), endsAt: utc('13:00') })
      const bar = await createStation(db, { eventId: event.id })
      const kasse = await createStation(db, { eventId: event.id })
      await createStationSlot(db, { eventId: event.id, stationId: bar.id, slotId: slotA.id })
      await createStationSlot(db, { eventId: event.id, stationId: kasse.id, slotId: slotB.id })

      const results = await withTimeout(Promise.allSettled([
        signUp(deps(), { eventId: event.id, slotId: slotA.id, stationId: bar.id, personId: person.id }),
        signUp(deps(), { eventId: event.id, slotId: slotB.id, stationId: kasse.id, personId: person.id }),
      ]), 5_000, `round ${round}`)

      expect(results.filter(r => r.status === 'fulfilled'), `round ${round}`).toHaveLength(1)
      const [reason] = rejectionsOf(results)
      expect(reason, `round ${round}`).toBeInstanceOf(OverlapError)
      const rows = await assignmentsOf(event.id)
      expect(rows, `round ${round}`).toHaveLength(1)
      // The rejection names the slot that won.
      expect((reason as OverlapError).conflict.slotId, `round ${round}`).toBe(rows[0]?.slotId)
      expect(await logsOf(event.id), `round ${round}`).toHaveLength(1)
    }
  })

  it('(c) two helpers swapping full stations A and B concurrently: no deadlock, consistent end state', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const swap = await swapSetup()
      // X locks (A, B) and Y locks (B, A) as requested; sorted locking makes both take the lower id first.
      const results = await withTimeout(Promise.allSettled([swap.moveX(), swap.moveY()]), 5_000, `round ${round}`)
      await expectSwapConsistent(swap, results, `round ${round}`)
    }
  })

  it('(c) forced interleaving: while the lower station row is held elsewhere, the swap still cannot deadlock', { timeout: 60_000 }, async () => {
    // With locks taken in request order this interleaving deadlocks deterministically: X waits for the
    // held lower row, Y locks the higher row and queues behind X, X then needs the higher row from Y.
    for (let round = 0; round < ROUNDS; round++) {
      const swap = await swapSetup()
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let holding!: () => void
      const held = new Promise<void>((resolve) => {
        holding = resolve
      })
      const blocker = db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM station_slot WHERE station_id = ${swap.lower} AND slot_id = ${swap.slotId} FOR UPDATE`)
        holding()
        await gate
      })
      await held
      const x = swap.moveX() // X is on the lower station and moves to the higher one
      await sleep(30)
      const y = swap.moveY()
      await sleep(30)
      release()
      await blocker
      const results = await withTimeout(Promise.allSettled([x, y]), 5_000, `round ${round}`)
      await expectSwapConsistent(swap, results, `round ${round}`)
    }
  })

  it('50 members signing up as floater in parallel all succeed', { timeout: 30_000 }, async () => {
    const event = await createEvent(db)
    const slot = await createSlot(db, { eventId: event.id, startsAt: utc('10:00'), endsAt: utc('12:00') })
    const floater = await createFloaterStation(db, { eventId: event.id })
    const people = await Promise.all(Array.from({ length: 50 }, () => createMember(db, event)))

    const results = await Promise.allSettled(people.map(p =>
      signUp(deps(), { eventId: event.id, slotId: slot.id, stationId: floater.id, personId: p.id }),
    ))
    expect(rejectionsOf(results)).toEqual([])
    expect(await assignmentsOf(event.id)).toHaveLength(50)
    expect(await logsOf(event.id)).toHaveLength(50)
  })
})
