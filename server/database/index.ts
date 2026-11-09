import { drizzle } from 'drizzle-orm/node-postgres'
import type pg from 'pg'
import { createPool } from './client'
import * as schema from './schema'

export function createDb(pool: pg.Pool = createPool()) {
  return drizzle(pool, { schema })
}

export type Database = ReturnType<typeof createDb>
