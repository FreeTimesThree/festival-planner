import { defineConfig } from 'vitest/config'

// The whole suite runs twice, once per process time zone, so that code which
// accidentally depends on the server time zone fails in at least one run.
const zones = [
  { name: 'tz-utc', tz: 'UTC' },
  { name: 'tz-berlin', tz: 'Europe/Berlin' },
]

export default defineConfig({
  test: {
    projects: zones.map(({ name, tz }) => ({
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
