import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// Same aliases as nuxt.config.ts and tests/tsconfig.json
const alias = {
  '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
  '#modules': fileURLToPath(new URL('./server/modules', import.meta.url)),
  '~': fileURLToPath(new URL('./app', import.meta.url)),
};

// The whole suite runs twice, once per process time zone, so that code which
// accidentally depends on the server time zone fails in at least one run.
const zones = [
  { name: 'tz-utc', tz: 'UTC' },
  { name: 'tz-berlin', tz: 'Europe/Berlin' },
];

export default defineConfig({
  test: {
    // Connection budget (see tests/helpers/db.ts): at most 4 test files run at once, so the peak stays
    // around 35 database connections instead of ~60 with one worker per core; the run takes ~4 s longer.
    maxWorkers: 4,
    projects: [...zones.map(({ name, tz }) => ({
      resolve: { alias },
      test: {
        name,
        environment: 'node',
        include: ['tests/**/*.test.ts'],
        exclude: ['tests/frontend/**', '**/node_modules/**'],
        globalSetup: ['tests/global-setup.ts'],
        env: { TZ: tz },
      },
    })),
    // Frontend tests (light: render and basics) run once, in a DOM environment, without the database.
    {
      plugins: [vue()],
      resolve: { alias },
      test: {
        name: 'frontend',
        environment: 'happy-dom',
        include: ['tests/frontend/**/*.test.ts'],
      },
    }],
  },
});
