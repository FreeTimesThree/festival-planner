// Lists addresses with locked or many login codes: `pnpm admin:login-report [--hours N]`. Logic lives in scripts/lib/admin-login-report.ts.
// Run through tsx with eslint.tsconfig.json so that `#shared/*` and `#modules/*` resolve (see package.json).
import { runLoginReport } from './lib/admin-login-report';

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

process.exitCode = await runLoginReport(
  process.argv.slice(2),
  process.env,
  { out: line => console.info(line), err: line => console.error(line) },
);
