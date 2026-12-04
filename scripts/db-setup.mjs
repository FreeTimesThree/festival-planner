// Applies the database migrations: `pnpm db:setup [--yes]` or `node scripts/db-setup.mjs [--yes]`.
// Needs only the production dependencies. Logic lives in scripts/lib/db-setup.mjs.
import { createInterface } from 'node:readline/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { runDbSetup } from './lib/db-setup.mjs';

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

process.exitCode = await runDbSetup(
  process.argv.slice(2),
  process.env,
  {
    out: line => console.info(line),
    err: line => console.error(line),
    async confirm(question) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      // No input (closed stdin, no terminal) counts as "no" instead of waiting forever.
      const closed = new Promise(resolve => rl.once('close', () => resolve('')));
      try {
        return /^(y|yes|j|ja)$/i.test((await Promise.race([rl.question(`${question} [y/N] `), closed])).trim());
      }
      finally {
        rl.close();
      }
    },
  },
  {
    migrationsFolder: join(root, 'server', 'database', 'migrations'),
    createPool: connectionString => new pg.Pool({ connectionString, max: 1 }),
    migrate: (pool, migrationsFolder) => migrate(drizzle(pool), { migrationsFolder }),
  },
);
