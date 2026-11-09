import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestPool } from '../helpers/db'

const pool = createTestPool()
afterAll(() => pool.end())

describe('migrations', () => {
  it('enables the btree_gist extension', async () => {
    const { rows } = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist\'')
    expect(rows).toHaveLength(1)
  })

  it('is a no-op when the migrator runs a second time', async () => {
    await expect(
      migrate(drizzle(pool), { migrationsFolder: 'server/database/migrations' }),
    ).resolves.not.toThrow()
  })
})
