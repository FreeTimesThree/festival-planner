import { readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, describe, expect, inject, it } from 'vitest'
import { createTestPool } from '../helpers/db'

const pool = createTestPool()
afterAll(() => pool.end())

describe('migrations', () => {
  // Local and CI Postgres offer btree_gist (needed by the exclusion-constraint test in
  // capabilities.test.ts); production (Uberspace) may run without it, see the guard test below.
  it('enables the btree_gist extension', async () => {
    const { rows } = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist\'')
    expect(rows).toHaveLength(1)
  })

  it('skips the extension guard block without error when the extension is unavailable', async () => {
    const sql = readFileSync('server/database/migrations/0000_enable_btree_gist.sql', 'utf8')
      .replaceAll('btree_gist', 'btree_gist_does_not_exist')
    expect(sql).toContain('pg_available_extensions')
    await expect(pool.query(sql)).resolves.toBeDefined()
    const { rows } = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist_does_not_exist\'')
    expect(rows).toHaveLength(0)
  })

  it('is a no-op when the migrator runs a second time', async () => {
    await expect(
      migrate(drizzle(pool), { migrationsFolder: 'server/database/migrations', migrationsSchema: inject('testSchema') }),
    ).resolves.not.toThrow()
  })
})
