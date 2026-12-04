// Testable core of `pnpm admin:login-report [--hours N]`. No top-level side effects; scripts/admin-login-report.ts wires `process` into it.
// Read-only; output goes to the terminal only (it contains addresses, which logs never do).
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { IDENTITY_LIMITS, loginAbuseReport } from '#modules/identity';
import { readDatabaseConfig } from '../../server/database/config';
import * as schema from '../../server/database/schema';

const USAGE = 'Usage: pnpm admin:login-report [--hours N]\n'
  + '  Lists addresses with locked login codes and with many codes requested (default 24 hours, at most the code retention).\n';

export interface LoginReportIo {
  out: (line: string) => void
  err: (line: string) => void
}

export interface LoginReportDeps {
  createPool: (connectionString: string) => pg.Pool
}

const defaultDeps: LoginReportDeps = {
  createPool: connectionString => new pg.Pool({ connectionString, max: 1 }),
};

/** Hours from the arguments: undefined when absent (default), null when invalid. */
function parseHours(argv: readonly string[]): number | null | undefined {
  if (argv.length === 0) {
    return undefined;
  }
  const [flag, value, ...rest] = argv;
  if (flag !== '--hours' || value === undefined || rest.length > 0) {
    return null;
  }
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const hours = Number(value);
  return Number.isSafeInteger(hours) && hours >= 1 ? hours : null;
}

/** Returns the process exit code. Connects only after the arguments and the config passed. */
export async function runLoginReport(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  io: LoginReportIo,
  deps: LoginReportDeps = defaultDeps,
): Promise<number> {
  const hours = parseHours(argv);
  if (hours === null) {
    io.err('admin-login-report: --hours expects a positive whole number');
    io.err(USAGE);
    return 1;
  }

  let connectionString: string;
  let url: URL;
  try {
    connectionString = readDatabaseConfig(env).connectionString;
    url = new URL(connectionString);
  }
  catch (error) {
    io.err(error instanceof TypeError ? 'admin-login-report: DATABASE_URL is not a valid URL' : `admin-login-report: ${(error as Error).message}`);
    return 1;
  }

  // Never print the user, password or raw URL.
  io.out(`Target database: ${decodeURIComponent(url.pathname.replace(/^\//, ''))} on ${url.hostname}`);

  const pool = deps.createPool(connectionString);
  try {
    const db = drizzle(pool, { schema });
    const report = await loginAbuseReport({ db, clock: () => new Date(), limits: { ...IDENTITY_LIMITS } }, { hours });
    io.out(`Codes created since ${report.since.toISOString()}`);
    io.out('');
    io.out(`Locked addresses (${report.lockedAddresses.length}):`);
    for (const row of report.lockedAddresses) {
      io.out(`  ${row.address}  locked codes: ${row.lockedCodes}  codes requested: ${row.codesRequested}`);
    }
    if (report.lockedAddresses.length === 0) {
      io.out('  none');
    }
    io.out('');
    io.out(`Busy addresses (${report.busyAddresses.length}):`);
    for (const row of report.busyAddresses) {
      io.out(`  ${row.address}  codes requested: ${row.codesRequested}`);
    }
    if (report.busyAddresses.length === 0) {
      io.out('  none');
    }
    return 0;
  }
  catch (error) {
    io.err(`admin-login-report: failed: ${(error as Error).message}`);
    return 1;
  }
  finally {
    await pool.end();
  }
}
