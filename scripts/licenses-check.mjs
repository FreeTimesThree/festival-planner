import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLicenses } from './lib/licenses-check.mjs';

const root = process.env.LICENSES_CHECK_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

if (!existsSync(join(root, 'node_modules'))) {
  console.error('node_modules not found: run pnpm install first.');
  process.exit(1);
}

function list(flag) {
  const out = execFileSync('pnpm', ['licenses', 'list', '--json', flag], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(out);
}

const allowlist = JSON.parse(readFileSync(join(root, 'licenses.allowlist.json'), 'utf8'));
const { ok, failures, report } = checkLicenses({ prod: list('--prod'), dev: list('--dev'), allowlist });

if (report.dev.length > 0) {
  console.log('Dev dependency license report (does not affect exit code):');
  for (const v of report.dev) {
    console.log(`  ${v.name}@${v.version}: ${v.license}`);
  }
}

if (!ok) {
  console.error('Production dependencies with licenses not on the allowlist:');
  for (const v of failures) {
    console.error(`  ${v.name}@${v.version}: ${v.license}`);
  }
  process.exit(1);
}
console.log('All production dependency licenses are allowed.');
