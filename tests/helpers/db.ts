import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { inject } from 'vitest';
import * as schema from '../../server/database/schema';

// Connection budget: every test file opens its own pools, in both time-zone projects and several files at
// once, and the default postgres:18 (local Docker and the CI service container) allows 97 usable connections.
// Target for one full `pnpm test`: peak of at most 45 simultaneous connections, so two runs side by side still fit.
// Measure: run `pnpm test` and meanwhile poll `select count(*) from pg_stat_activity where datname is not null
// and pid <> pg_backend_pid()` (psql with `\watch 0.02`), take the maximum. Therefore: small default pool, idle
// connections released quickly, every pool closed in afterAll, large `max` only where a test needs real parallelism.
export function createTestPool(max = 2): pg.Pool {
  return new pg.Pool({
    connectionString: inject('testDatabaseUrl'),
    max,
    idleTimeoutMillis: 1000,
    options: `-c search_path=${inject('testSchema')},public`,
  });
}

export type TestTx = NodePgDatabase<typeof schema>;

/**
 * Drizzle handle on its own pool for the current test schema (same search_path as createTestPool).
 * `max` is the pool size (default 2); concurrency tests pass a larger one.
 * The caller closes the pool: `await db.$client.end()` (for example in afterAll).
 */
export function createTestDb(max?: number) {
  return drizzle(createTestPool(max), { schema });
}

/** Runs fn inside a transaction on the given pool and always rolls back afterwards. */
export async function withTransaction<T>(pool: pg.Pool, fn: (tx: TestTx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      return await fn(drizzle(client, { schema }));
    }
    finally {
      await client.query('ROLLBACK');
    }
  }
  finally {
    client.release();
  }
}
