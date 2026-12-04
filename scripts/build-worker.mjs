// Bundles server/worker/main.ts into .output/worker.mjs and scripts/mail-test.ts into .output/mail-test.mjs
// (`pnpm build:worker`). Dependencies are bundled in too: the deployed app has no node_modules next to them
// (Nitro traces its own copies into .output/server) and no tsx.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
for (const [entry, outfile] of [['server/worker/main.ts', 'worker.mjs'], ['scripts/mail-test.ts', 'mail-test.mjs']]) {
  await build({
    entryPoints: [`${root}${entry}`],
    outfile: `${root}.output/${outfile}`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    external: ['pg-native'],
    banner: { js: 'import { createRequire as __createRequire } from \'node:module\'; const require = __createRequire(import.meta.url);' },
    alias: { '#shared': `${root}shared`, '#modules': `${root}server/modules` },
    logLevel: 'info',
  });
}
