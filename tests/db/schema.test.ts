import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { event } from '../../server/database/schema'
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
async function newEvent(ownerId?: string) {
  return id('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [
    ownerId ?? await newPerson(), randomUUID(), T0, T1,
  ])
}
const newSlot = (eventId: string) =>
  id('INSERT INTO slot (event_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [eventId, randomUUID(), T0, T1])
const newStation = (eventId: string, kind = 'normal') =>
  id('INSERT INTO station (event_id, name, kind) VALUES ($1, $2, $3) RETURNING id', [eventId, randomUUID(), kind])
const count = async (table: string, col: string, value: string) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [value])).rows[0]!.n

describe('schema defaults', () => {
  it('defaults timezone, status and uuid v7 ids', async () => {
    const eid = await newEvent()
    const { rows } = await pool.query(
      'SELECT timezone, status, substring(id::text, 15, 1) AS v FROM event WHERE id = $1', [eid])
    expect(rows[0]).toEqual({ timezone: 'Europe/Berlin', status: 'concept', v: '7' })
  })
})

describe('uniqueness', () => {
  it('rejects duplicate person.email', async () => {
    const email = `${randomUUID()}@example.test`
    await pool.query('INSERT INTO person (email) VALUES ($1)', [email])
    await expect(pool.query('INSERT INTO person (email) VALUES ($1)', [email])).rejects.toMatchObject({ code: '23505' })
  })

  it('rejects duplicate membership', async () => {
    const eid = await newEvent()
    const pid = await newPerson()
    await pool.query('INSERT INTO membership (event_id, person_id) VALUES ($1, $2)', [eid, pid])
    await expect(pool.query('INSERT INTO membership (event_id, person_id) VALUES ($1, $2)', [eid, pid]))
      .rejects.toMatchObject({ code: '23505' })
  })

  it('allows one floater per event, any number of normal stations', async () => {
    const e1 = await newEvent()
    const e2 = await newEvent()
    await newStation(e1, 'floater')
    await expect(newStation(e1, 'floater')).rejects.toMatchObject({ code: '23505' })
    await expect(newStation(e2, 'floater')).resolves.toBeTruthy()
    await newStation(e1)
    await newStation(e1)
    await newStation(e1)
  })
})

describe('checks', () => {
  it('rejects ends_at <= starts_at on slot and event', async () => {
    const eid = await newEvent()
    for (const end of [T0, '2026-06-01T07:00:00Z']) {
      await expect(pool.query('INSERT INTO slot (event_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [eid, 'x', T0, end]))
        .rejects.toMatchObject({ code: '23514' })
      await expect(pool.query('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [await newPerson(), 'x', T0, end]))
        .rejects.toMatchObject({ code: '23514' })
    }
  })

  it('rejects station_slot.required = 0', async () => {
    const eid = await newEvent()
    await expect(pool.query(
      'INSERT INTO station_slot (event_id, station_id, slot_id, required) VALUES ($1, $2, $3, 0)',
      [eid, await newStation(eid), await newSlot(eid)],
    )).rejects.toMatchObject({ code: '23514' })
  })
})

describe('event languages and station description', () => {
  const insEventFor = async (locales: string[], defaultLocale: string) => pool.query(
    'INSERT INTO event (owner_id, name, starts_at, ends_at, locales, default_locale) VALUES ($1, $2, $3, $4, $5, $6)',
    [await newPerson(), 'x', T0, T1, locales, defaultLocale],
  )

  it('defaults to de and en with de as default', async () => {
    const { rows } = await pool.query('SELECT locales, default_locale FROM event WHERE id = $1', [await newEvent()])
    expect(rows[0]).toEqual({ locales: ['de', 'en'], default_locale: 'de' })
  })

  it('accepts a single supported language', async () => {
    await insEventFor(['en'], 'en')
  })

  it('rejects an empty list, an unknown language and a default outside the list', async () => {
    await expect(insEventFor([], 'de')).rejects.toMatchObject({ code: '23514' })
    await expect(insEventFor(['de', 'fr'], 'de')).rejects.toMatchObject({ code: '23514' })
    await expect(insEventFor(['de'], 'en')).rejects.toMatchObject({ code: '23514' })
  })

  it('allows a station without description', async () => {
    const eid = await newEvent()
    const sid = await newStation(eid)
    expect((await pool.query('SELECT description FROM station WHERE id = $1', [sid])).rows[0]).toEqual({ description: null })
  })
})

describe('foreign keys', () => {
  const ins = 'INSERT INTO station_slot (event_id, station_id, slot_id, required) VALUES ($1, $2, $3, 1)'

  it('accepts a consistent station_slot', async () => {
    const eid = await newEvent()
    await pool.query(ins, [eid, await newStation(eid), await newSlot(eid)])
  })

  it('rejects a station or slot from another event', async () => {
    const e1 = await newEvent()
    const e2 = await newEvent()
    await expect(pool.query(ins, [e1, await newStation(e2), await newSlot(e1)])).rejects.toMatchObject({ code: '23503' })
    await expect(pool.query(ins, [e1, await newStation(e1), await newSlot(e2)])).rejects.toMatchObject({ code: '23503' })
  })

  it('cascades event deletion', async () => {
    const owner = await newPerson()
    const eid = await newEvent(owner)
    const member = await newPerson()
    await pool.query('INSERT INTO membership (event_id, person_id) VALUES ($1, $2)', [eid, member])
    await pool.query(ins, [eid, await newStation(eid), await newSlot(eid)])
    await pool.query('DELETE FROM event WHERE id = $1', [eid])
    for (const t of ['membership', 'slot', 'station', 'station_slot']) {
      expect(await count(t, 'event_id', eid)).toBe(0)
    }
  })

  it('restricts person deletion when owning an event or a member', async () => {
    const owner = await newPerson()
    await newEvent(owner)
    await expect(pool.query('DELETE FROM person WHERE id = $1', [owner])).rejects.toMatchObject({ code: '23001' })
    const member = await newPerson()
    await pool.query('INSERT INTO membership (event_id, person_id) VALUES ($1, $2)', [await newEvent(), member])
    await expect(pool.query('DELETE FROM person WHERE id = $1', [member])).rejects.toMatchObject({ code: '23001' })
  })
})

describe('typing and migration', () => {
  it('types event.timezone as SupportedZone', () => {
    type Insert = typeof event.$inferInsert
    const ok: Insert['timezone'] = 'Europe/Berlin'
    // @ts-expect-error not a supported zone
    const bad: Insert['timezone'] = 'Europe/Berlinn'
    expect([ok, bad]).toHaveLength(2)
  })

  it('keeps event.timezone plain text in the migration', () => {
    const file = readdirSync('server/database/migrations').filter(f => f.startsWith('0001_'))[0]!
    const sql = readFileSync(`server/database/migrations/${file}`, 'utf8')
    expect(sql).toMatch(/"timezone" text DEFAULT 'Europe\/Berlin' NOT NULL/)
  })
})
