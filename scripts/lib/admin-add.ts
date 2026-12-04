// Testable core of `pnpm admin:add <email>`. No top-level side effects; scripts/admin-add.ts wires `process` into it.
// Unlike the dev seed this may run against a real server (over SSH), so a remote host needs confirmation.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { addPlatformAdmin, isPlatformAdmin } from '#modules/identity';
import { normalizeAddress } from '#shared/schemas';
import { readDatabaseConfig } from '../../server/database/config';
import * as schema from '../../server/database/schema';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

const USAGE = 'Usage: pnpm admin:add <email> [--yes]\n'
  + '  Makes the address a platform admin (idempotent). The person row is created at first login.\n'
  + '  --yes  skip the confirmation for a non-local database host\n';

export interface AdminAddIo {
  confirm: (question: string) => Promise<boolean>
  out: (line: string) => void
  err: (line: string) => void
}

export interface AdminAddDeps {
  createPool: (connectionString: string) => pg.Pool
}

const defaultDeps: AdminAddDeps = {
  createPool: connectionString => new pg.Pool({ connectionString, max: 1 }),
};

/** Returns the process exit code. Connects only after arguments, config and confirmation passed. */
export async function runAdminAdd(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  io: AdminAddIo,
  deps: AdminAddDeps = defaultDeps,
): Promise<number> {
  const yes = argv.includes('--yes');
  const positional = argv.filter(arg => arg !== '--yes');
  const wantsHelp = positional.some(arg => arg === '--help' || arg === '-h');
  const email = positional.length === 1 ? normalizeAddress(positional[0]!) : null;
  if (wantsHelp || !email) {
    if (!wantsHelp) {
      io.err(positional.length === 0 ? 'admin-add: email address is missing' : 'admin-add: expected exactly one valid email address');
    }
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
    io.err(error instanceof TypeError ? 'admin-add: DATABASE_URL is not a valid URL' : `admin-add: ${(error as Error).message}`);
    return 1;
  }

  // Never print the user, password or raw URL.
  const host = url.hostname;
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  io.out(`Target database: ${database} on ${host}`);

  if (!LOCAL_HOSTS.has(host) && !yes) {
    const confirmed = await io.confirm(`"${host}" is not a local host. Add ${email} as platform admin there?`);
    if (!confirmed) {
      io.err('admin-add: aborted, nothing changed');
      return 1;
    }
  }

  const pool = deps.createPool(connectionString);
  try {
    const db = drizzle(pool, { schema });
    const existed = await isPlatformAdmin({ db }, email);
    const stored = await addPlatformAdmin({ db }, { email });
    io.out(existed ? `${stored} is already admin` : `${stored} is now admin`);
    return 0;
  }
  catch (error) {
    io.err(`admin-add: failed: ${(error as Error).message}`);
    return 1;
  }
  finally {
    await pool.end();
  }
}
