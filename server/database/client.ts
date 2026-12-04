import pg from 'pg';
import { readDatabaseConfig } from './config';

/** A free connection must arrive within 10 s, otherwise the caller gets an error instead of hanging forever. */
const CONNECTION_TIMEOUT_MS = 10_000;

export function createPool(env: Record<string, string | undefined> = process.env): pg.Pool {
  const { connectionString, poolMin, poolMax } = readDatabaseConfig(env);
  return new pg.Pool({ connectionString, min: poolMin, max: poolMax, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS });
}
