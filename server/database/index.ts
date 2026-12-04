import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { createPool } from './client';
import * as schema from './schema';

export function createDb(pool: pg.Pool = createPool()) {
  return drizzle(pool, { schema });
}

export type Database = ReturnType<typeof createDb>;
/** Handle passed to the callback of `db.transaction(...)`. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Services take either handle: the database outside a transaction, or the `tx` of the owning service. */
export type DbOrTx = Database | Tx;
