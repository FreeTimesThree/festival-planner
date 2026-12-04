import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool } from '../helpers/db';

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(10);
});

afterAll(async () => {
  await pool.end();
});

describe('db-capabilities (a): row lock for capacity', () => {
  beforeAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_assignment, cap_shift');
    await pool.query('CREATE TABLE cap_shift (id int PRIMARY KEY, capacity int NOT NULL)');
    await pool.query(
      'CREATE TABLE cap_assignment (id serial PRIMARY KEY, shift_id int NOT NULL REFERENCES cap_shift(id), person_id int NOT NULL)',
    );
  });

  afterAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_assignment, cap_shift');
  });

  async function signUp(shiftId: number, personId: number): Promise<boolean> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      try {
        const shift = await client.query<{ capacity: number }>(
          'SELECT capacity FROM cap_shift WHERE id = $1 FOR UPDATE',
          [shiftId],
        );
        const count = await client.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM cap_assignment WHERE shift_id = $1',
          [shiftId],
        );
        if (count.rows[0]!.n >= shift.rows[0]!.capacity) {
          await client.query('ROLLBACK');
          return false;
        }
        await client.query('INSERT INTO cap_assignment (shift_id, person_id) VALUES ($1, $2)', [
          shiftId,
          personId,
        ]);
        await client.query('COMMIT');
        return true;
      }
      catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    finally {
      client.release();
    }
  }

  it('lets exactly `capacity` of 10 parallel sign-ups succeed', async () => {
    await pool.query('INSERT INTO cap_shift (id, capacity) VALUES (1, 3)');
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => signUp(1, i + 1)));
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(results.filter(r => !r)).toHaveLength(7);
    const rows = await pool.query('SELECT count(*)::int AS n FROM cap_assignment');
    expect(rows.rows[0].n).toBe(3);
  });
});

describe('db-capabilities (b): exclusion constraint', () => {
  beforeAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_person_shift');
    await pool.query(`CREATE TABLE cap_person_shift (
      id serial PRIMARY KEY,
      person_id int NOT NULL,
      time_range tstzrange NOT NULL,
      EXCLUDE USING gist (person_id WITH =, time_range WITH &&)
    )`);
  });

  afterAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_person_shift');
  });

  const insert = (client: pg.Pool | pg.PoolClient, person: number, from: string, to: string) =>
    client.query('INSERT INTO cap_person_shift (person_id, time_range) VALUES ($1, tstzrange($2, $3, \'[)\'))', [
      person,
      `2026-06-01T${from}:00Z`,
      `2026-06-01T${to}:00Z`,
    ]);

  it('rejects overlapping ranges for the same person with 23P01', async () => {
    await insert(pool, 1, '10:00', '12:00');
    await expect(insert(pool, 1, '11:00', '13:00')).rejects.toMatchObject({ code: '23P01' });
  });

  it('allows touching half-open ranges', async () => {
    await insert(pool, 2, '10:00', '11:00');
    await insert(pool, 2, '11:00', '12:00');
  });

  it('allows overlapping ranges for different persons', async () => {
    await insert(pool, 3, '10:00', '12:00');
    await insert(pool, 4, '10:00', '12:00');
  });

  it('lets exactly one of two concurrent overlapping inserts succeed', async () => {
    const [a, b] = await Promise.all([pool.connect(), pool.connect()]);
    try {
      const results = await Promise.allSettled([insert(a, 5, '10:00', '12:00'), insert(b, 5, '11:00', '13:00')]);
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ code: '23P01' });
    }
    finally {
      a.release();
      b.release();
    }
  });
});

describe('db-capabilities (c): timestamptz round trip', () => {
  const expectedOffset = process.env.TZ === 'Europe/Berlin' ? -60 : 0;

  beforeAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_instant');
    await pool.query('CREATE TABLE cap_instant (id int PRIMARY KEY, at timestamptz NOT NULL)');
  });

  afterAll(async () => {
    await pool.query('DROP TABLE IF EXISTS cap_instant');
  });

  it('runs in the intended process time zone', () => {
    expect(['UTC', 'Europe/Berlin']).toContain(process.env.TZ);
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(expectedOffset);
  });

  it.each([
    '2026-03-29T00:59:59.000Z',
    '2026-03-29T01:00:00.000Z',
    '2026-10-25T00:59:59.000Z',
    '2026-10-25T01:00:00.000Z',
  ])('returns %s unchanged', async (iso) => {
    await pool.query('DELETE FROM cap_instant');
    await pool.query('INSERT INTO cap_instant (id, at) VALUES (1, $1)', [iso]);
    const { rows } = await pool.query<{ at: Date }>('SELECT at FROM cap_instant WHERE id = 1');
    expect(rows[0]!.at.toISOString()).toBe(iso);
  });
});
