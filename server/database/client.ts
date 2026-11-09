import pg from 'pg'
import { readDatabaseConfig } from './config'

export function createPool(env: Record<string, string | undefined> = process.env): pg.Pool {
  const { connectionString, poolMax } = readDatabaseConfig(env)
  return new pg.Pool({ connectionString, max: poolMax })
}
