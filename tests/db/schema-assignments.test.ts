import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ASSIGNMENT_ACTION } from '../../shared/domain/assignment-action'
import { createTestPool } from '../helpers/db'

let pool: pg.Pool

beforeAll(() => {
  pool = createTestPool(5)
})
afterAll(() => pool.end())

const T0 = '2026-06-01T08:00:00Z'
const T1 = '2026-06-01T10:00:00Z'

async function id(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(sql, params)
  return rows[0]!.id
}
const newPerson = () => id('INSERT INTO person (email) VALUES ($1) RETURNING id', [`${randomUUID()}@example.test`])
const newEvent = async () =>
  id('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [await newPerson(), randomUUID(), T0, T1])
const newSlot = (eventId: string) =>
  id('INSERT INTO slot (event_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [eventId, randomUUID(), T0, T1])
const newStation = (eventId: string, kind = 'normal') =>
  id('INSERT INTO station (event_id, name, kind) VALUES ($1, $2, $3) RETURNING id', [eventId, randomUUID(), kind])
const assign = (eventId: string, slotId: string, personId: string, stationId: string) =>
  id('INSERT INTO assignment (event_id, slot_id, person_id, station_id) VALUES ($1, $2, $3, $4) RETURNING id', [eventId, slotId, personId, stationId])
const log = (eventId: string, slotId: string, personId: string, stationId: string | null, prev: string | null, action = 'signed_up') =>
  id('INSERT INTO assignment_log (event_id, slot_id, person_id, station_id, previous_station_id, action, author_id) VALUES ($1, $2, $3, $4, $5, $6, $3) RETURNING id',
    [eventId, slotId, personId, stationId, prev, action])
const count = async (table: string, col: string, value: string) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [value])).rows[0]!.n

async function setup() {
  const e = await newEvent()
  return { e, slot: await newSlot(e), st: await newStation(e), st2: await newStation(e), p: await newPerson() }
}

describe('assignment', () => {
  it('rejects a second sign-up in the same slot, even with another station', async () => {
    const { e, slot, st, st2, p } = await setup()
    await assign(e, slot, p, st)
    await expect(assign(e, slot, p, st)).rejects.toMatchObject({ code: '23505' })
    await expect(assign(e, slot, p, st2)).rejects.toMatchObject({ code: '23505' })
  })

  it('accepts the same person in another slot', async () => {
    const { e, slot, st, p } = await setup()
    await assign(e, slot, p, st)
    await expect(assign(e, await newSlot(e), p, st)).resolves.toBeTruthy()
  })

  it('rejects a station or slot from another event', async () => {
    const { e, slot, st, p } = await setup()
    const other = await newEvent()
    await expect(assign(e, slot, p, await newStation(other))).rejects.toMatchObject({ code: '23503' })
    await expect(assign(e, await newSlot(other), p, st)).rejects.toMatchObject({ code: '23503' })
  })

  it('accepts the floater station without station_slot rows', async () => {
    const e = await newEvent()
    await expect(assign(e, await newSlot(e), await newPerson(), await newStation(e, 'floater'))).resolves.toBeTruthy()
  })
})

describe('assignment_log', () => {
  it('survives deleting the assignment and the slot', async () => {
    const { e, slot, st, p } = await setup()
    const aid = await assign(e, slot, p, st)
    await log(e, slot, p, st, null)
    await pool.query('DELETE FROM assignment WHERE id = $1', [aid])
    expect(await count('assignment_log', 'event_id', e)).toBe(1)
    await pool.query('DELETE FROM slot WHERE id = $1', [slot])
    expect(await count('assignment_log', 'event_id', e)).toBe(1)
  })

  it('is removed with the event together with assignments', async () => {
    const { e, slot, st, p } = await setup()
    await assign(e, slot, p, st)
    await log(e, slot, p, st, null)
    await pool.query('DELETE FROM event WHERE id = $1', [e])
    expect(await count('assignment', 'event_id', e)).toBe(0)
    expect(await count('assignment_log', 'event_id', e)).toBe(0)
  })

  it('round trips station_id and previous_station_id', async () => {
    const { e, slot, st, st2, p } = await setup()
    const a = await log(e, slot, p, st2, st, 'station_changed')
    const b = await log(e, slot, p, null, st2, 'withdrawn')
    const { rows } = await pool.query('SELECT id, station_id, previous_station_id FROM assignment_log WHERE id = ANY($1)', [[a, b]])
    const by = Object.fromEntries(rows.map(r => [r.id, r]))
    expect(by[a]).toMatchObject({ station_id: st2, previous_station_id: st })
    expect(by[b]).toMatchObject({ station_id: null, previous_station_id: st2 })
  })

  it('accepts every action and rejects unknown ones', async () => {
    const { e, slot, st, p } = await setup()
    for (const action of Object.values(ASSIGNMENT_ACTION)) await log(e, slot, p, st, null, action)
    expect(await count('assignment_log', 'event_id', e)).toBe(Object.values(ASSIGNMENT_ACTION).length)
    await expect(log(e, slot, p, st, null, 'bogus')).rejects.toMatchObject({ code: '22P02' })
  })
})
