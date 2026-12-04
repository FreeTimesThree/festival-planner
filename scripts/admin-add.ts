// Makes an address platform admin: `pnpm admin:add <email> [--yes]`. Logic lives in scripts/lib/admin-add.ts.
// Run through tsx with eslint.tsconfig.json so that `#shared/*` and `#modules/*` resolve (see package.json).
import { createInterface } from 'node:readline/promises';
import { runAdminAdd } from './lib/admin-add';

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

process.exitCode = await runAdminAdd(
  process.argv.slice(2),
  process.env,
  {
    out: line => console.info(line),
    err: line => console.error(line),
    async confirm(question) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      // No input (closed stdin, no terminal) counts as "no" instead of waiting forever.
      const closed = new Promise<string>(resolve => rl.once('close', () => resolve('')));
      try {
        return /^(y|yes|j|ja)$/i.test((await Promise.race([rl.question(`${question} [y/N] `), closed])).trim());
      }
      finally {
        rl.close();
      }
    },
  },
);
