// Bundles server/worker/main.ts into .output/worker.mjs (`pnpm build:worker`). Dependencies are bundled in too:
// the deployed app has no node_modules next to .output/worker.mjs (Nitro traces its own copies into .output/server).
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
await build({
  entryPoints: [`${root}server/worker/main.ts`],
  outfile: `${root}.output/worker.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  external: ['pg-native'],
  banner: { js: 'import { createRequire as __createRequire } from \'node:module\'; const require = __createRequire(import.meta.url);' },
  alias: { '#shared': `${root}shared`, '#modules': `${root}server/modules` },
  logLevel: 'info',
})
