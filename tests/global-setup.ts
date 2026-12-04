// Schema per run, not database per run: on Uberspace the database user has no CREATEDB and there is
// only one database, so the test setup must work inside the existing database (local, CI, Uberspace).
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { readDatabaseConfig } from '../server/database/config';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string
    testSchema: string
  }
}

export default async function setup(project: TestProject) {
  if (!process.env.DATABASE_URL) {
    try {
      process.loadEnvFile('.env');
    }
    catch {
      // no .env file, readDatabaseConfig reports the missing variable
    }
  }
  const { connectionString } = readDatabaseConfig(process.env);

  const name = `festival_test_${randomBytes(6).toString('hex')}`;

  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    // The extension lives in public so it survives dropping the test schema. Guarded like migration 0000.
    await admin.query(`DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'btree_gist') THEN
    CREATE EXTENSION IF NOT EXISTS btree_gist SCHEMA public;
  END IF;
END
$$`);
    await admin.query(`CREATE SCHEMA "${name}"`);
  }
  finally {
    await admin.end();
  }

  try {
    const pool = new pg.Pool({ connectionString, max: 1, options: `-c search_path=${name},public` });
    try {
      await migrate(drizzle(pool), { migrationsFolder: 'server/database/migrations', migrationsSchema: name });
    }
    finally {
      await pool.end();
    }
  }
  catch (error) {
    await dropSchema(connectionString, name);
    throw error;
  }

  project.provide('testDatabaseUrl', connectionString);
  project.provide('testSchema', name);

  return async () => {
    await dropSchema(connectionString, name);
  };
}

async function dropSchema(connectionString: string, name: string) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    await admin.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  }
  finally {
    await admin.end();
  }
}
