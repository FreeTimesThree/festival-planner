import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Same aliases as nuxt.config.ts and tests/tsconfig.json
const alias = {
  '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
  '#modules': fileURLToPath(new URL('./server/modules', import.meta.url)),
}

// The whole suite runs twice, once per process time zone, so that code which
// accidentally depends on the server time zone fails in at least one run.
const zones = [
  { name: 'tz-utc', tz: 'UTC' },
  { name: 'tz-berlin', tz: 'Europe/Berlin' },
]

export default defineConfig({
  test: {
    projects: zones.map(({ name, tz }) => ({
      resolve: { alias },
      test: {
        name,
        environment: 'node',
        include: ['tests/**/*.test.ts'],
        globalSetup: ['tests/global-setup.ts'],
        env: { TZ: tz },
      },
    })),
  },
})
