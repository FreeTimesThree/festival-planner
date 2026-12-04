import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, describe, expect, inject, it } from 'vitest';
import pg from 'pg';
import { createTestPool } from '../helpers/db';

const pool = createTestPool();
afterAll(() => pool.end());

describe('migrations', () => {
  // Local and CI Postgres offer btree_gist (needed by the exclusion-constraint test in
  // capabilities.test.ts); production (Uberspace) may run without it, see the guard test below.
  it('enables the btree_gist extension', async () => {
    const { rows } = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist\'');
    expect(rows).toHaveLength(1);
  });

  it('skips the extension guard block without error when the extension is unavailable', async () => {
    const sql = readFileSync('server/database/migrations/0000_enable_btree_gist.sql', 'utf8')
      .replaceAll('btree_gist', 'btree_gist_does_not_exist');
    expect(sql).toContain('pg_available_extensions');
    await expect(pool.query(sql)).resolves.toBeDefined();
    const { rows } = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist_does_not_exist\'');
    expect(rows).toHaveLength(0);
  });

  it('is a no-op when the migrator runs a second time', async () => {
    await expect(
      migrate(drizzle(pool), { migrationsFolder: 'server/database/migrations', migrationsSchema: inject('testSchema') }),
    ).resolves.not.toThrow();
  });
});

describe('shift migration', () => {
  // Applies the files one by one in a scratch schema: up to the last one with the old slot model and rows,
  // then the shift migration on top of that populated schema.
  it('applies on a database holding old slots, floater stations, assignments and log rows', async () => {
    const dir = 'server/database/migrations';
    const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
    const shiftFile = files.find(f => f.startsWith('0007_'))!;
    const old = files.filter(f => f < shiftFile);
    const schema = `festival_mig_${randomBytes(4).toString('hex')}`;
    const client = new pg.Client({ connectionString: inject('testDatabaseUrl'), options: `-c search_path=${schema},public` });
    await client.connect();
    const run = async (file: string) => {
      for (const statement of readFileSync(`${dir}/${file}`, 'utf8').split('--> statement-breakpoint')) {
        await client.query(statement);
      }
    };
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      for (const file of old) {
        await run(file);
      }

      const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0].id as string;
      const person = await one('INSERT INTO person (email) VALUES ($1) RETURNING id', [`${schema}@example.test`]);
      const ev = await one('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, now(), now() + interval \'1 day\') RETURNING id', [person, 'old']);
      const slot = await one('INSERT INTO slot (event_id, name, starts_at, ends_at) VALUES ($1, $2, now(), now() + interval \'1 hour\') RETURNING id', [ev, 'old slot']);
      const floater = await one('INSERT INTO station (event_id, name, kind) VALUES ($1, \'\', \'floater\') RETURNING id', [ev]);
      const normal = await one('INSERT INTO station (event_id, name) VALUES ($1, \'Bar\') RETURNING id', [ev]);
      await client.query('INSERT INTO station_slot (event_id, station_id, slot_id, required) VALUES ($1, $2, $3, 2)', [ev, normal, slot]);
      await client.query('INSERT INTO assignment (event_id, slot_id, person_id, station_id) VALUES ($1, $2, $3, $4)', [ev, slot, person, floater]);
      await client.query('INSERT INTO assignment_log (event_id, slot_id, person_id, station_id, action, author_id) VALUES ($1, $2, $3, $4, \'signed_up\', $3)', [ev, slot, person, floater]);

      await run(shiftFile);

      const tables = (await client.query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', [schema])).rows.map(r => r.table_name);
      expect(tables).toContain('shift');
      expect(tables).not.toContain('slot');
      expect(tables).not.toContain('station_slot');
      const kind = await client.query('SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = \'station\' AND column_name = \'kind\'', [schema]);
      expect(kind.rowCount).toBe(0);
      // stations stay (the floater becomes an ordinary one), old sign-ups and their log are gone
      expect((await client.query('SELECT count(*)::int AS n FROM station WHERE event_id = $1', [ev])).rows[0].n).toBe(2);
      expect((await client.query('SELECT count(*)::int AS n FROM assignment')).rows[0].n).toBe(0);
      expect((await client.query('SELECT count(*)::int AS n FROM assignment_log')).rows[0].n).toBe(0);
      await client.query('INSERT INTO shift (event_id, station_id, starts_at, ends_at, capacity) VALUES ($1, $2, now(), now() + interval \'1 hour\', 1)', [ev, floater]);
    }
    finally {
      await client.query(`DROP SCHEMA "${schema}" CASCADE`);
      await client.end();
    }
  });
});
