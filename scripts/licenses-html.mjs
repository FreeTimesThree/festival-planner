import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLicensesHtml } from './lib/licenses-html.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const templatesDir = join(root, 'scripts', 'templates');
const template = name => readFileSync(join(templatesDir, name), 'utf8');

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
if (!repository) {
  console.error('package.json has no repository field.');
  process.exit(1);
}
const repositoryUrl = repository.replace(/^git\+/, '').replace(/\.git$/, '');

const prod = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--json', '--prod'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
}));

const html = generateLicensesHtml({
  prod,
  repositoryUrl,
  resetCss: readFileSync(join(root, 'app', 'assets', 'css', 'reset.css'), 'utf8').trim(),
  templates: {
    page: template('licenses-page.html'),
    block: template('license-block.html'),
    item: template('package-item.html'),
    anchorItem: template('package-anchor-item.html'),
    text: template('license-text.html'),
    copyright: template('copyright-item.html'),
  },
});

mkdirSync(join(root, 'public'), { recursive: true });
writeFileSync(join(root, 'public', 'licenses.html'), html);
console.log('Wrote public/licenses.html');
