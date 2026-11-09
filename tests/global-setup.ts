import { randomBytes } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { readDatabaseConfig } from '../server/database/config'

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string
  }
}

function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString)
  url.pathname = `/${database}`
  return url.toString()
}

export default async function setup(project: TestProject) {
  if (!process.env.DATABASE_URL) {
    try {
      process.loadEnvFile('.env')
    }
    catch {
      // no .env file, readDatabaseConfig reports the missing variable
    }
  }
  const { connectionString } = readDatabaseConfig(process.env)

  const name = `festival_test_${randomBytes(6).toString('hex')}`
  const testUrl = withDatabase(connectionString, name)

  // Maintenance connection on the server's default "postgres" database.
  const admin = new pg.Client({ connectionString: withDatabase(connectionString, 'postgres') })
  await admin.connect()
  try {
    await admin.query(`CREATE DATABASE "${name}"`)
  }
  finally {
    await admin.end()
  }

  try {
    const pool = new pg.Pool({ connectionString: testUrl, max: 1 })
    try {
      await migrate(drizzle(pool), { migrationsFolder: 'server/database/migrations' })
    }
    finally {
      await pool.end()
    }
  }
  catch (error) {
    await dropDatabase(connectionString, name)
    throw error
  }

  project.provide('testDatabaseUrl', testUrl)

  return async () => {
    await dropDatabase(connectionString, name)
  }
}

async function dropDatabase(connectionString: string, name: string) {
  const admin = new pg.Client({ connectionString: withDatabase(connectionString, 'postgres') })
  await admin.connect()
  try {
    await admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [name],
    )
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`)
  }
  finally {
    await admin.end()
  }
}
