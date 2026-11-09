import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { inject } from 'vitest'
import * as schema from '../../server/database/schema'

export function createTestPool(max = 5): pg.Pool {
  return new pg.Pool({ connectionString: inject('testDatabaseUrl'), max })
}

export type TestTx = ReturnType<typeof drizzle<typeof schema>>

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
