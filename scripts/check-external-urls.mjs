import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkExternalUrls } from './lib/external-urls.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] ?? '.output/public';
const allowlist = JSON.parse(readFileSync(join(here, 'external-hosts.allowlist.json'), 'utf8'));

const { ok, findings } = checkExternalUrls(dir, allowlist);
if (!ok) {
  console.error('External URLs found (not on scripts/external-hosts.allowlist.json):');
  for (const f of findings) {
    console.error(`  ${f.file}: ${f.url}`);
  }
  process.exit(1);
}
console.log(`No external URLs in ${dir}.`);
