export interface DatabaseConfig {
  connectionString: string
  poolMin: number
  poolMax: number
}

const DEFAULT_POOL_MIN = 1;
const DEFAULT_POOL_MAX = 10;

function readWholeNumber(env: Record<string, string | undefined>, name: string, lowest: number): number | undefined {
  const raw = env[name]?.trim();
  if (!raw) {
    return undefined;
  }
  if (!/^\d+$/.test(raw) || Number(raw) < lowest) {
    throw new Error(`${name} must be ${lowest === 0 ? 'a non-negative' : 'a positive'} integer, got "${raw}"`);
  }
  return Number(raw);
}

export function readDatabaseConfig(env: Record<string, string | undefined>): DatabaseConfig {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set (expected a PostgreSQL connection string)');
  }

  const explicitMin = readWholeNumber(env, 'DATABASE_POOL_MIN', 0);
  const poolMax = readWholeNumber(env, 'DATABASE_POOL_MAX', 1) ?? DEFAULT_POOL_MAX;
  if (explicitMin !== undefined && explicitMin > poolMax) {
    throw new Error(`DATABASE_POOL_MIN (${explicitMin}) must not be larger than DATABASE_POOL_MAX (${poolMax})`);
  }
  const poolMin = explicitMin ?? DEFAULT_POOL_MIN;

  return { connectionString, poolMin, poolMax };
}
