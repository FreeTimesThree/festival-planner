export interface DatabaseConfig {
  connectionString: string
  poolMax: number
}

const DEFAULT_POOL_MAX = 5

export function readDatabaseConfig(env: Record<string, string | undefined>): DatabaseConfig {
  const connectionString = env.DATABASE_URL?.trim()
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set (expected a PostgreSQL connection string)')
  }

  const rawPoolMax = env.DATABASE_POOL_MAX?.trim()
  let poolMax = DEFAULT_POOL_MAX
  if (rawPoolMax) {
    if (!/^\d+$/.test(rawPoolMax) || Number(rawPoolMax) < 1) {
      throw new Error(`DATABASE_POOL_MAX must be a positive integer, got "${rawPoolMax}"`)
    }
    poolMax = Number(rawPoolMax)
  }

  return { connectionString, poolMax }
}
