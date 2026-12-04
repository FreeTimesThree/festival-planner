// Testable core of `pnpm db:setup`. No top-level side effects; scripts/db-setup.mjs wires `process` into it.
// Plain JavaScript on purpose: it must run on a server that only has the production dependencies
// (`drizzle-orm`, `pg`), without `tsx` or `drizzle-kit`. It does not create the database or its user:
// the host provides those (on Uberspace there is no superuser). It only applies the migrations.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
// `uuidv7()` (column defaults) exists from PostgreSQL 18.
const MIN_SERVER_VERSION_NUM = 180000;

const USAGE = 'Usage: pnpm db:setup [--yes]\n'
  + '  Checks the connection to DATABASE_URL and applies all pending migrations (idempotent).\n'
  + '  The database and its user must already exist. Prints no user, password or raw URL.\n'
  + '  --yes  skip the confirmation for a non-local database host\n';

/** Number of migrations the repository ships, from drizzle's journal. */
export function countShippedMigrations(migrationsFolder) {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'));
  return journal.entries.length;
}

/** Number of migrations already recorded in the database (0 when drizzle's table does not exist yet). */
async function countAppliedMigrations(pool) {
  const { rows: tables } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'`,
  );
  if (tables.length === 0) {
    return 0;
  }
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
  return rows[0].n;
}

/**
 * Returns the process exit code. Connects only after arguments, config and confirmation passed.
 * `deps` = { createPool, migrate, migrationsFolder } (injected so the logic stays testable without migrating a real database).
 */
export async function runDbSetup(argv, env, io, deps) {
  const yes = argv.includes('--yes');
  const unknown = argv.filter(arg => arg !== '--yes');
  if (unknown.length > 0) {
    if (!unknown.some(arg => arg === '--help' || arg === '-h')) {
      io.err(`db-setup: unknown argument "${unknown[0]}"`);
    }
    io.err(USAGE);
    return 1;
  }

  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    io.err('db-setup: DATABASE_URL is not set (expected a PostgreSQL connection string)');
    return 1;
  }
  let url;
  try {
    url = new URL(connectionString);
  }
  catch {
    io.err('db-setup: DATABASE_URL is not a valid URL');
    return 1;
  }

  // Never print the user, password or raw URL.
  const host = url.hostname;
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  io.out(`Target database: ${database} on ${host}`);

  if (!LOCAL_HOSTS.has(host) && !yes) {
    const confirmed = await io.confirm(`"${host}" is not a local host. Apply the migrations to "${database}" there?`);
    if (!confirmed) {
      io.err('db-setup: aborted, nothing changed');
      return 1;
    }
  }

  let shipped;
  try {
    shipped = countShippedMigrations(deps.migrationsFolder);
  }
  catch {
    io.err('db-setup: migrations folder not found or unreadable (is server/database/migrations next to this script?)');
    return 1;
  }

  const pool = deps.createPool(connectionString);
  try {
    const { rows } = await pool.query(`SELECT current_setting('server_version_num')::int AS version_num, current_setting('server_version') AS version`);
    const { version_num: versionNum, version } = rows[0];
    if (versionNum < MIN_SERVER_VERSION_NUM) {
      io.err(`db-setup: PostgreSQL ${version} is too old, 18 or newer is required (uuidv7())`);
      return 1;
    }
    io.out(`Connected, PostgreSQL ${version}`);

    const before = await countAppliedMigrations(pool);
    await deps.migrate(pool, deps.migrationsFolder);
    const after = await countAppliedMigrations(pool);
    const applied = after - before;
    io.out(applied === 0
      ? `Already up to date (${after} of ${shipped} migrations applied)`
      : `Applied ${applied} migration${applied === 1 ? '' : 's'} (${after} of ${shipped} now applied)`);
    return 0;
  }
  catch (error) {
    // Messages from pg can name the host or user; the connection string itself is never part of them.
    io.err(`db-setup: failed: ${error.message}`);
    return 1;
  }
  finally {
    await pool.end();
  }
}
