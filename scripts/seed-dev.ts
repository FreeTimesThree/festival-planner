// Builds the reference festival scenario in the LOCAL development database (`pnpm db:seed`).
// Runs through `tsx` (see package.json): Node's built-in type stripping cannot be used because the
// schema and shared code import each other without file extensions (`./person`, not `./person.ts`),
// which Node's ESM loader rejects. tsx (MIT) resolves them and needs no Nuxt aliases, since the seed
// code only uses relative imports.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { readDatabaseConfig } from '../server/database/config';
import { buildFestivalScenario } from '../server/database/seed/festival-scenario';
import * as schema from '../server/database/schema';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

function fail(message: string): never {
  console.error(`seed-dev: ${message}`);
  process.exit(1);
}

let connectionString: string;
try {
  connectionString = readDatabaseConfig(process.env).connectionString;
}
catch (error) {
  fail((error as Error).message);
}

// Safety check before any connection attempt: the seed must never touch a remote database.
let host: string;
try {
  host = new URL(connectionString).hostname;
}
catch {
  fail('DATABASE_URL is not a valid URL');
}
if (!LOCAL_HOSTS.has(host)) {
  fail(`refusing to seed host "${host}": only localhost or 127.0.0.1 are allowed`);
}

const pool = new pg.Pool({ connectionString, max: 1 });
try {
  const db = drizzle(pool, { schema });
  // Unique tag so the seed can run repeatedly (person.email is unique).
  const scenario = await buildFestivalScenario(db, { emailTag: Date.now().toString(36), withAssignments: true });
  console.info(`Seeded event ${scenario.eventId}: ${scenario.persons.length} persons, ${scenario.stations.length} stations, ${scenario.shifts.length} shifts, ${scenario.assignments} assignments`);
}
finally {
  await pool.end();
}
