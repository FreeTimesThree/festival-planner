// Reference-size load test: 200 members sign up in parallel (pool of 20 connections) in the festival scenario.
// Afterwards the invariants are checked in the database. Pool: 20 per time-zone project (40 at most).
import { randomUUID } from 'node:crypto'
import { eq, like, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assignment, assignmentLog, membership, person, station, stationSlot } from '../../../server/database/schema'
import { buildFestivalScenario } from '../../../server/database/seed/festival-scenario'
import type { FestivalScenario } from '../../../server/database/seed/festival-scenario'
import { createPrng } from '../../../server/database/seed/prng'
import { createTestDb } from '../../helpers/db'
import { AlreadySignedUpError, OverlapError, signUp, StationFullError } from '#modules/assignments'
import { listSlotsWithPhase } from '#modules/slots'

const POOL_SIZE = 20
const MAX_DURATION_MS = 60_000

let db: ReturnType<typeof createTestDb>

beforeAll(async () => {
  db = createTestDb(POOL_SIZE)
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)))
})
afterAll(() => db.$client.end())

const clock = () => new Date('2026-07-01T08:00:00Z')
const deps = () => ({ db, clock })

describe('reference festival scenario', () => {
  const emailTag = randomUUID()
  let scenario: FestivalScenario

  beforeAll(async () => {
    scenario = await buildFestivalScenario(db, { emailTag })
  })

  it('builds the agreed size', async () => {
    const { eventId } = scenario
    expect(await db.select().from(person).where(like(person.email, `%.${emailTag}@example.test`))).toHaveLength(200)
    expect(await db.select().from(membership).where(eq(membership.eventId, eventId))).toHaveLength(200)
    const slots = await listSlotsWithPhase(db, eventId)
    expect(slots).toHaveLength(20)
    expect(slots.filter(s => s.phase === 'setup')).toHaveLength(2)
    expect(slots.filter(s => s.phase === 'event')).toHaveLength(16)
    expect(slots.filter(s => s.phase === 'teardown')).toHaveLength(2)
    const stations = await db.select().from(station).where(eq(station.eventId, eventId))
    expect(stations.filter(s => s.kind === 'normal')).toHaveLength(38)
    expect(stations.filter(s => s.kind === 'floater')).toHaveLength(1)
    const rows = await db.select().from(stationSlot).where(eq(stationSlot.eventId, eventId))
    expect(rows).toHaveLength(496)
    expect(rows.every(r => r.required >= 2 && r.required <= 4)).toBe(true)
  })

  it('200 members sign up in parallel without breaking an invariant', { timeout: 120_000 }, async () => {
    const { eventId, persons, slots, stations, floaterStationId } = scenario
    const rand = createPrng(20260710)
    const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!
    const eventSlots = slots.filter(s => s.kind === 'event')
    const eventStations = stations.filter(s => s.phase === 'event')

    // Plan all attempts up front from the seeded PRNG so the run is reproducible.
    const plans = persons.map((p) => {
      const picked = [...eventSlots].sort(() => rand() - 0.5).slice(0, 5)
      const attempts = picked.map(sl => ({
        slotId: sl.id,
        // skewed towards low indexes so that some popular stations fill up
        stationId: eventStations[Math.floor(rand() ** 2 * eventStations.length)]!.id,
      }))
      // some floater attempts, partly in a slot the person already tried (-> AlreadySignedUp or Overlap-free success)
      if (rand() < 0.5) attempts.push({ slotId: pick(eventSlots).id, stationId: floaterStationId })
      if (rand() < 0.2) attempts.push({ slotId: pick(slots).id, stationId: floaterStationId })
      return { personId: p.id, attempts }
    })

    const acceptable = [StationFullError, OverlapError, AlreadySignedUpError]
    const unexpected: unknown[] = []
    const succeeded: Array<{ personId: string, slotId: string }> = []
    const counts = new Map<string, number>()

    const started = performance.now()
    await Promise.all(plans.map(async ({ personId, attempts }) => {
      for (const attempt of attempts) {
        try {
          await signUp(deps(), { eventId, personId, ...attempt })
          succeeded.push({ personId, slotId: attempt.slotId })
        }
        catch (error) {
          const name = error instanceof Error ? error.constructor.name : String(error)
          counts.set(name, (counts.get(name) ?? 0) + 1)
          if (!acceptable.some(cls => error instanceof cls)) unexpected.push(error)
        }
      }
    }))
    const duration = performance.now() - started
    console.info(`reference scenario: ${plans.reduce((n, p) => n + p.attempts.length, 0)} attempts, ${succeeded.length} succeeded, rejections ${JSON.stringify(Object.fromEntries(counts))}, ${Math.round(duration)} ms`)

    expect(unexpected).toEqual([])
    expect(duration).toBeLessThan(MAX_DURATION_MS)

    // Invariants from the database.
    const rows = await db.select().from(assignment).where(eq(assignment.eventId, eventId))
    expect(rows).toHaveLength(succeeded.length)

    const required = new Map((await db.select().from(stationSlot).where(eq(stationSlot.eventId, eventId)))
      .map(r => [`${r.stationId}|${r.slotId}`, r.required]))
    const perStationSlot = new Map<string, number>()
    for (const r of rows) {
      if (r.stationId === floaterStationId) continue
      const key = `${r.stationId}|${r.slotId}`
      perStationSlot.set(key, (perStationSlot.get(key) ?? 0) + 1)
    }
    for (const [key, n] of perStationSlot) {
      expect(required.has(key), `station_slot ${key} exists`).toBe(true)
      expect(n, `station_slot ${key}`).toBeLessThanOrEqual(required.get(key)!)
    }

    const overlaps = await db.execute(sql`
      SELECT a.person_id FROM assignment a
      JOIN assignment b ON a.person_id = b.person_id AND a.id < b.id
      JOIN slot sa ON sa.id = a.slot_id
      JOIN slot sb ON sb.id = b.slot_id
      WHERE a.event_id = ${eventId} AND sa.starts_at < sb.ends_at AND sb.starts_at < sa.ends_at`)
    expect(overlaps.rows).toHaveLength(0)

    const logs = await db.select().from(assignmentLog).where(eq(assignmentLog.eventId, eventId))
    expect(logs).toHaveLength(succeeded.length)
    expect(logs.every(l => l.action === 'signed_up')).toBe(true)
    const logKeys = new Set(logs.map(l => `${l.personId}|${l.slotId}`))
    expect(logKeys.size).toBe(logs.length)
    for (const s of succeeded) {
      expect(logKeys.has(`${s.personId}|${s.slotId}`)).toBe(true)
    }
  })
})
