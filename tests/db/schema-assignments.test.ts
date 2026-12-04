import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSIGNMENT_ACTION } from '#shared/domain/assignment-action';
import { createTestPool } from '../helpers/db';

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(5);
});
afterAll(() => pool.end());

const T0 = '2026-06-01T08:00:00Z';
const T1 = '2026-06-01T10:00:00Z';

async function id(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(sql, params);
  return rows[0]!.id;
}
const newPerson = () => id('INSERT INTO person (email) VALUES ($1) RETURNING id', [`${randomUUID()}@example.test`]);
const newEvent = async () =>
  id('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [await newPerson(), randomUUID(), T0, T1]);
const newStation = (eventId: string) =>
  id('INSERT INTO station (event_id, name) VALUES ($1, $2) RETURNING id', [eventId, randomUUID()]);
const newShift = (eventId: string, stationId: string, capacity = 2) =>
  id('INSERT INTO shift (event_id, station_id, starts_at, ends_at, capacity) VALUES ($1, $2, $3, $4, $5) RETURNING id', [eventId, stationId, T0, T1, capacity]);
const assign = (eventId: string, shiftId: string, personId: string) =>
  id('INSERT INTO assignment (event_id, shift_id, person_id) VALUES ($1, $2, $3) RETURNING id', [eventId, shiftId, personId]);
const log = (eventId: string, shiftId: string, personId: string, stationId: string | null, prev: string | null, action = 'signed_up', previousShiftId: string | null = null) =>
  id('INSERT INTO assignment_log (event_id, shift_id, previous_shift_id, person_id, station_id, previous_station_id, action, author_id) VALUES ($1, $2, $7, $3, $4, $5, $6, $3) RETURNING id',
    [eventId, shiftId, personId, stationId, prev, action, previousShiftId]);
const count = async (table: string, col: string, value: string) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [value])).rows[0]!.n;

async function setup() {
  const e = await newEvent();
  const st = await newStation(e);
  const st2 = await newStation(e);
  return { e, st, st2, shift: await newShift(e, st), shift2: await newShift(e, st2), p: await newPerson() };
}

describe('assignment', () => {
  it('rejects a second sign-up for the same shift', async () => {
    const { e, shift, p } = await setup();
    await assign(e, shift, p);
    await expect(assign(e, shift, p)).rejects.toMatchObject({ code: '23505' });
  });

  it('accepts the same person in another shift and another person in the same shift', async () => {
    const { e, shift, shift2, p } = await setup();
    await assign(e, shift, p);
    await expect(assign(e, shift2, p)).resolves.toBeTruthy();
    await expect(assign(e, shift, await newPerson())).resolves.toBeTruthy();
  });

  it('rejects a shift of another event', async () => {
    const { e, p } = await setup();
    const other = await newEvent();
    const foreign = await newShift(other, await newStation(other));
    await expect(assign(e, foreign, p)).rejects.toMatchObject({ code: '23503' });
  });

  it('is deleted with its shift, and with its station through the shift', async () => {
    const { e, st, shift, shift2, p } = await setup();
    await assign(e, shift, p);
    await assign(e, shift2, p);
    await pool.query('DELETE FROM shift WHERE id = $1', [shift]);
    expect(await count('assignment', 'shift_id', shift)).toBe(0);
    expect(await count('assignment', 'shift_id', shift2)).toBe(1);
    await pool.query('DELETE FROM station WHERE id = $1', [st]);
    await pool.query('DELETE FROM shift WHERE id = $1', [shift2]);
    expect(await count('assignment', 'event_id', e)).toBe(0);
  });
});

describe('assignment_log', () => {
  it('survives deleting the assignment and the shift', async () => {
    const { e, st, shift, p } = await setup();
    const aid = await assign(e, shift, p);
    await log(e, shift, p, st, null);
    await pool.query('DELETE FROM assignment WHERE id = $1', [aid]);
    expect(await count('assignment_log', 'event_id', e)).toBe(1);
    await pool.query('DELETE FROM shift WHERE id = $1', [shift]);
    expect(await count('assignment_log', 'event_id', e)).toBe(1);
  });

  it('is removed with the event together with assignments', async () => {
    const { e, st, shift, p } = await setup();
    await assign(e, shift, p);
    await log(e, shift, p, st, null);
    await pool.query('DELETE FROM event WHERE id = $1', [e]);
    expect(await count('assignment', 'event_id', e)).toBe(0);
    expect(await count('assignment_log', 'event_id', e)).toBe(0);
  });

  it('round trips shift, station and their previous values', async () => {
    const { e, st, st2, shift, shift2, p } = await setup();
    const a = await log(e, shift2, p, st2, st, 'station_changed', shift);
    const b = await log(e, shift2, p, null, st2, 'withdrawn');
    const { rows } = await pool.query('SELECT id, shift_id, previous_shift_id, station_id, previous_station_id FROM assignment_log WHERE id = ANY($1)', [[a, b]]);
    const by = Object.fromEntries(rows.map(r => [r.id, r]));
    expect(by[a]).toMatchObject({ shift_id: shift2, previous_shift_id: shift, station_id: st2, previous_station_id: st });
    expect(by[b]).toMatchObject({ station_id: null, previous_station_id: st2, previous_shift_id: null });
  });

  it('accepts every action and rejects unknown ones', async () => {
    const { e, st, shift, p } = await setup();
    for (const action of Object.values(ASSIGNMENT_ACTION)) {
      await log(e, shift, p, st, null, action);
    }
    expect(await count('assignment_log', 'event_id', e)).toBe(Object.values(ASSIGNMENT_ACTION).length);
    await expect(log(e, shift, p, st, null, 'bogus')).rejects.toMatchObject({ code: '22P02' });
  });
});
