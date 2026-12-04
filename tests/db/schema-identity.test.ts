import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { person } from '../../server/database/schema';
import { createTestPool } from '../helpers/db';

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(5);
});
afterAll(() => pool.end());

const T1 = '2026-06-01T10:00:00Z';
const rnd = () => randomUUID();

async function newPerson(): Promise<string> {
  const { rows } = await pool.query<{ id: string }>('INSERT INTO person (email) VALUES ($1) RETURNING id', [`${rnd()}@example.test`]);
  return rows[0]!.id;
}
const insertCode = (address: string, hash: string) =>
  pool.query('INSERT INTO login_code (address, code_hash, expires_at) VALUES ($1, $2, $3)', [address, hash, T1]);

describe('login_code', () => {
  it('rejects a duplicate (address, code_hash) but accepts the same hash for another address', async () => {
    const address = `${rnd()}@example.test`;
    const hash = rnd();
    await insertCode(address, hash);
    await expect(insertCode(address, hash)).rejects.toMatchObject({ code: '23505' });
    await insertCode(`${rnd()}@example.test`, hash);
  });

  it('rejects an upper-case address', async () => {
    await expect(insertCode(`A${rnd()}@example.test`, rnd())).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects negative attempts', async () => {
    await expect(pool.query(
      'INSERT INTO login_code (address, code_hash, expires_at, attempts) VALUES ($1, $2, $3, -1)',
      [`${rnd()}@example.test`, rnd(), T1],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('sets defaults', async () => {
    const address = `${rnd()}@example.test`;
    await insertCode(address, rnd());
    const { rows } = await pool.query(
      'SELECT attempts, created_at IS NOT NULL AS has_created, consumed_at, invalidated_at FROM login_code WHERE address = $1', [address]);
    expect(rows[0]).toEqual({ attempts: 0, has_created: true, consumed_at: null, invalidated_at: null });
  });
});

describe('session', () => {
  const insertSession = (personId: string, hash: string) =>
    pool.query('INSERT INTO session (person_id, token_hash) VALUES ($1, $2)', [personId, hash]);

  it('rejects a duplicate token_hash', async () => {
    const hash = rnd();
    await insertSession(await newPerson(), hash);
    await expect(insertSession(await newPerson(), hash)).rejects.toMatchObject({ code: '23505' });
  });

  it('is deleted together with the person', async () => {
    const pid = await newPerson();
    await insertSession(pid, rnd());
    await pool.query('DELETE FROM person WHERE id = $1', [pid]);
    const { rows } = await pool.query('SELECT 1 FROM session WHERE person_id = $1', [pid]);
    expect(rows).toHaveLength(0);
  });

  it('needs an existing person', async () => {
    await expect(insertSession(rnd(), rnd())).rejects.toMatchObject({ code: '23503' });
  });

  it('sets timestamps by default', async () => {
    const pid = await newPerson();
    await insertSession(pid, rnd());
    const { rows } = await pool.query('SELECT created_at, last_active_at FROM session WHERE person_id = $1', [pid]);
    expect(rows[0].created_at).toBeInstanceOf(Date);
    expect(rows[0].last_active_at).toBeInstanceOf(Date);
  });
});

describe('lower-case emails', () => {
  it.each(['person', 'owner_allowlist'])('%s rejects a mixed-case email', async (table) => {
    await expect(pool.query(`INSERT INTO ${table} (email) VALUES ($1)`, [`Anna${rnd()}@Example.org`]))
      .rejects.toMatchObject({ code: '23514' });
    await pool.query(`INSERT INTO ${table} (email) VALUES ($1)`, [`anna${rnd()}@example.org`]);
  });
});

describe('platform_admin', () => {
  it('rejects a duplicate email', async () => {
    const email = `${rnd()}@example.test`;
    await pool.query('INSERT INTO platform_admin (email) VALUES ($1)', [email]);
    await expect(pool.query('INSERT INTO platform_admin (email) VALUES ($1)', [email])).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects an upper-case email', async () => {
    await expect(pool.query('INSERT INTO platform_admin (email) VALUES ($1)', [`A${rnd()}@example.test`]))
      .rejects.toMatchObject({ code: '23514' });
  });
});

describe('person.locale', () => {
  it('is nullable and null by default', async () => {
    const pid = await newPerson();
    const { rows } = await pool.query('SELECT locale FROM person WHERE id = $1', [pid]);
    expect(rows[0].locale).toBeNull();
  });

  it('is typed as Locale', () => {
    type Insert = typeof person.$inferInsert;
    const ok: Insert['locale'] = 'de';
    // @ts-expect-error not a supported locale
    const bad: Insert['locale'] = 'dee';
    expect([ok, bad]).toHaveLength(2);
  });

  it('is added to person as plain text, and only that', () => {
    const file = readdirSync('server/database/migrations').filter(f => f.startsWith('0003_'))[0]!;
    const sql = readFileSync(`server/database/migrations/${file}`, 'utf8');
    expect(sql).toContain('ALTER TABLE "person" ADD COLUMN "locale" text;');
    expect(sql.match(/ALTER TABLE "person"/g)).toHaveLength(1);
    expect(sql).not.toContain('"public"');
  });
});

describe('privacy guard', () => {
  it('has no IP or user agent columns', async () => {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name IN ('login_code', 'session', 'platform_admin')`);
    expect(rows.length).toBeGreaterThan(10);
    const bad = rows.map(r => r.column_name).filter(n => n.split('_').some(p => p === 'ip' || p === 'agent' || p === 'user_agent'));
    expect(bad).toEqual([]);
  });
});

describe('login_release', () => {
  const insertRelease = (actorId: string, personId: string | null) =>
    pool.query('INSERT INTO login_release (actor_id, person_id) VALUES ($1, $2)', [actorId, personId]);
  const countFor = async (column: 'actor_id' | 'person_id', id: string) =>
    (await pool.query(`SELECT 1 FROM login_release WHERE ${column} = $1`, [id])).rows.length;

  it('has exactly the expected columns', async () => {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'login_release' ORDER BY column_name`);
    expect(rows.map(r => r.column_name)).toEqual(['actor_id', 'id', 'person_id', 'released_at']);
  });

  it('allows a NULL person (network release) and sets the time', async () => {
    const actor = await newPerson();
    await insertRelease(actor, null);
    const { rows } = await pool.query('SELECT person_id, released_at FROM login_release WHERE actor_id = $1', [actor]);
    expect(rows[0].person_id).toBeNull();
    expect(rows[0].released_at).toBeInstanceOf(Date);
  });

  it('needs existing persons', async () => {
    await expect(insertRelease(rnd(), null)).rejects.toMatchObject({ code: '23503' });
    await expect(insertRelease(await newPerson(), rnd())).rejects.toMatchObject({ code: '23503' });
  });

  it('is deleted together with the target person', async () => {
    const actor = await newPerson();
    const target = await newPerson();
    await insertRelease(actor, target);
    await pool.query('DELETE FROM person WHERE id = $1', [target]);
    expect(await countFor('person_id', target)).toBe(0);
    expect(await countFor('actor_id', actor)).toBe(0);
  });

  it('is deleted together with the actor', async () => {
    const actor = await newPerson();
    await insertRelease(actor, await newPerson());
    await insertRelease(actor, null);
    await pool.query('DELETE FROM person WHERE id = $1', [actor]);
    expect(await countFor('actor_id', actor)).toBe(0);
  });
});
