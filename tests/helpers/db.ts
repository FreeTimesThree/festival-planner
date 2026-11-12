import { drizzle } from 'drizzle-orm/node-postgres'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { inject } from 'vitest'
import * as schema from '../../server/database/schema'

export function createTestPool(max = 5): pg.Pool {
  return new pg.Pool({
    connectionString: inject('testDatabaseUrl'),
    max,
    options: `-c search_path=${inject('testSchema')},public`,
  })
}

export type TestTx = NodePgDatabase<typeof schema>

/**
 * Drizzle handle on its own pool for the current test schema (same search_path as createTestPool).
 * `max` is the pool size (default 5); concurrency tests pass a larger one.
 * The caller closes the pool: `await db.$client.end()` (for example in afterAll).
 */
export function createTestDb(max?: number) {
  return drizzle(createTestPool(max), { schema })
}

/** Runs fn inside a transaction on the given pool and always rolls back afterwards. */
export async function withTransaction<T>(pool: pg.Pool, fn: (tx: TestTx) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    try {
      return await fn(drizzle(client, { schema }))
    }
    finally {
      await client.query('ROLLBACK')
    }
  }
  finally {
    client.release()
  }
}
