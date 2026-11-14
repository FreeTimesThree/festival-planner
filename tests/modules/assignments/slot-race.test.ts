// Slot time change versus sign-up: the assignment paths read the slot FOR SHARE, `updateSlot`/`deleteSlot`
// lock it FOR UPDATE, so whichever comes second waits and then sees the committed state of the other.
// Real connections; a manual transaction holds a lock while the service call is started and checked as pending.
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assignment, slot as slotTable } from '../../../server/database/schema'
import { createTestDb } from '../../helpers/db'
import {
  createAssignment,
  createEvent,
  createMember,
  createSlot,
  createStation,
  createStationSlot,
} from '../../helpers/factories'
import { OverlapError, SlotNotFoundError, SlotStartedError, signUp } from '#modules/assignments'
import { deleteSlot, SlotChangeConflictError, SlotHasAssignmentsError, updateSlot } from '#modules/slots'

const POOL_SIZE = 15
const ROUNDS = 20

let db: ReturnType<typeof createTestDb>

beforeAll(async () => {
  db = createTestDb(POOL_SIZE)
  await Promise.all(Array.from({ length: POOL_SIZE }, () => db.execute(sql`SELECT pg_sleep(0.05)`)))
})
afterAll(() => db.$client.end())

const clock = () => new Date('2026-07-01T08:00:00Z')
const deps = () => ({ db, clock })
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`)
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: not finished within ${ms} ms (deadlock?)`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** Tracks whether a promise has settled, without awaiting it. */
function track<T>(promise: Promise<T>) {
  const state = { settled: false }
  void promise.then(() => undefined, () => undefined).then(() => {
    state.settled = true
  })
  return { state, promise }
}

/** Person P in slot A (10:00-12:00); slot B (14:00-16:00) offered at a station. */
async function setup() {
  const event = await createEvent(db)
  const station = await createStation(db, { eventId: event.id })
  const slotA = await createSlot(db, { eventId: event.id, name: 'A', startsAt: utc('10:00'), endsAt: utc('12:00') })
  const slotB = await createSlot(db, { eventId: event.id, name: 'B', startsAt: utc('14:00'), endsAt: utc('16:00') })
  for (const s of [slotA, slotB]) {
    await createStationSlot(db, { eventId: event.id, stationId: station.id, slotId: s.id, required: 10 })
  }
  const p = await createMember(db, event)
  await createAssignment(db, { eventId: event.id, slotId: slotA.id, personId: p.id, stationId: station.id })
  const signUpB = () => signUp(deps(), { eventId: event.id, slotId: slotB.id, stationId: station.id, personId: p.id })
  const moveB = () => updateSlot({ db }, { eventId: event.id, slotId: slotB.id, startsAt: utc('11:00'), endsAt: utc('13:00') })
  return { event, station, slotA, slotB, p, signUpB, moveB }
}

describe('slot time change versus sign-up', () => {
  it('a sign-up waits for a slot move in flight and then sees the overlap', async () => {
    const s = await setup()
    let pending!: ReturnType<typeof track>
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for update`)
      await tx.update(slotTable).set({ startsAt: utc('11:00'), endsAt: utc('13:00') }).where(eq(slotTable.id, s.slotB.id))
      pending = track(s.signUpB())
      await sleep(300)
      expect(pending.state.settled).toBe(false)
    })
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'signUp') as OverlapError
    expect(err).toBeInstanceOf(OverlapError)
    expect(err.conflict.slotId).toBe(s.slotA.id)
    expect(await db.select().from(assignment).where(eq(assignment.personId, s.p.id))).toHaveLength(1)
  })

  it('a slot move waits for a sign-up in flight and then rejects with the conflict', async () => {
    const s = await setup()
    let pending!: ReturnType<typeof track>
    await db.transaction(async (tx) => {
      // what signUp does up to just before the commit
      await tx.execute(sql`select id from person where id = ${s.p.id} for update`)
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for share`)
      await tx.insert(assignment).values({ eventId: s.event.id, slotId: s.slotB.id, personId: s.p.id, stationId: s.station.id })
      pending = track(s.moveB())
      await sleep(300)
      expect(pending.state.settled).toBe(false)
    })
    const err = await withTimeout(pending.promise.catch((e: unknown) => e), 5_000, 'updateSlot') as SlotChangeConflictError
    expect(err).toBeInstanceOf(SlotChangeConflictError)
    expect(err.conflicts).toHaveLength(1)
    expect(err.conflicts[0]!.personId).toBe(s.p.id)
    expect(err.conflicts[0]!.conflict.slotId).toBe(s.slotA.id)
    const [b] = await db.select().from(slotTable).where(eq(slotTable.id, s.slotB.id))
    expect(b!.startsAt).toEqual(utc('14:00'))
    expect(b!.endsAt).toEqual(utc('16:00'))
  })

  it('a slot start moved into the past makes the waiting sign-up fail with SlotStartedError', async () => {
    const s = await setup()
    // clock is 2026-07-01; B starts 07-10 14:00, so move the start before the clock
    const past = new Date('2026-06-30T10:00:00Z')
    let pending!: ReturnType<typeof track>
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for update`)
      await tx.update(slotTable).set({ startsAt: past }).where(eq(slotTable.id, s.slotB.id))
      pending = track(s.signUpB())
      await sleep(300)
      expect(pending.state.settled).toBe(false)
    })
    await expect(withTimeout(pending.promise, 5_000, 'signUp')).rejects.toBeInstanceOf(SlotStartedError)
    expect(await db.select().from(assignment).where(eq(assignment.personId, s.p.id))).toHaveLength(1)
  })

  it('deleteSlot with a sign-up in flight ends in a clean SlotHasAssignmentsError, no dangling assignment', async () => {
    const s = await setup()
    let pending!: ReturnType<typeof track>
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from person where id = ${s.p.id} for update`)
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for share`)
      await tx.insert(assignment).values({ eventId: s.event.id, slotId: s.slotB.id, personId: s.p.id, stationId: s.station.id })
      // slot B is 14-16, P also sits in A 10-12: no overlap, the sign-up is legitimate
      pending = track(deleteSlot({ db }, { eventId: s.event.id, slotId: s.slotB.id }))
      await sleep(300)
      expect(pending.state.settled).toBe(false)
    })
    await expect(withTimeout(pending.promise, 5_000, 'deleteSlot')).rejects.toBeInstanceOf(SlotHasAssignmentsError)
    expect(await db.select().from(assignment).where(eq(assignment.slotId, s.slotB.id))).toHaveLength(1)
  })

  it('a sign-up waiting for deleteSlot ends in SlotNotFoundError', async () => {
    const s = await setup()
    let pending!: ReturnType<typeof track>
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for update`)
      await tx.execute(sql`delete from station_slot where slot_id = ${s.slotB.id}`)
      await tx.execute(sql`delete from slot where id = ${s.slotB.id}`)
      pending = track(s.signUpB())
      await sleep(300)
      expect(pending.state.settled).toBe(false)
    })
    await expect(withTimeout(pending.promise, 5_000, 'signUp')).rejects.toBeInstanceOf(SlotNotFoundError)
  })

  it('shared slot locks do not block each other', async () => {
    const s = await setup()
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from slot where id = ${s.slotB.id} for share`)
      const other = await withTimeout(
        db.transaction(async tx2 => tx2.execute(sql`select id from slot where id = ${s.slotB.id} for share`)),
        2_000,
        'second share lock',
      )
      expect(other.rows).toHaveLength(1)
    })
  })

  it('stress: sign-ups and a slot shift in parallel never leave overlapping assignments and never deadlock', { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await setup()
      const others = await Promise.all(Array.from({ length: 5 }, () => createMember(db, s.event)))
      for (const o of others.slice(0, 3)) {
        await createAssignment(db, { eventId: s.event.id, slotId: s.slotA.id, personId: o.id, stationId: s.station.id })
      }
      const started = Date.now()
      const results = await withTimeout(Promise.allSettled([
        ...[s.p, ...others].map(person =>
          signUp(deps(), { eventId: s.event.id, slotId: s.slotB.id, stationId: s.station.id, personId: person.id })),
        s.moveB(),
      ]), 5_000, `round ${round}`)
      expect(Date.now() - started, `round ${round}`).toBeLessThan(5_000)
      for (const r of results) {
        if (r.status === 'rejected') {
          expect([OverlapError, SlotChangeConflictError].some(c => r.reason instanceof c), `round ${round}: ${String(r.reason)}`).toBe(true)
        }
      }
      const overlaps = await db.execute(sql`
        select count(*)::int as n
        from assignment a1
        join assignment a2 on a1.person_id = a2.person_id and a1.id < a2.id
        join slot s1 on s1.id = a1.slot_id
        join slot s2 on s2.id = a2.slot_id
        where a1.event_id = ${s.event.id} and s1.starts_at < s2.ends_at and s2.starts_at < s1.ends_at`)
      expect(overlaps.rows[0]!.n, `round ${round}`).toBe(0)
    }
  })
})
