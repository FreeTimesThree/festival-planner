import { defineConfig } from 'drizzle-kit';
import { readDatabaseConfig } from './server/database/config';

// drizzle-kit does not read .env itself; load it if present (real env vars win).
try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

export default defineConfig({
  dialect: 'postgresql',
  out: 'server/database/migrations',
  schema: 'server/database/schema/index.ts',
  dbCredentials: { url: readDatabaseConfig(process.env).connectionString },
});
