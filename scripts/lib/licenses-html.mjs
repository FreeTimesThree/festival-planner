import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from './render.mjs';

const TEXT_FILE = /^(licen[cs]e|copying)/i;
const SPDX_ID = /^[A-Za-z0-9.+-]+$/;

/** Reads the license text files of a package folder; empty string when there are none. */
export function readLicenseText(dir) {
  if (!existsSync(dir)) {
    return '';
  }
  const texts = readdirSync(dir)
    .filter(file => TEXT_FILE.test(file) && statSync(join(dir, file)).isFile())
    .sort()
    .map(file => readFileSync(join(dir, file), 'utf8').trim())
    .filter(Boolean);
  return texts.join('\n\n');
}

// Case-sensitive on purpose: wording such as "copyright notice and ..." must stay in the shared body.
const COPYRIGHT_LINE = /^\s*(?:Copyright\b(?!\s+(?:notice|holders?|owner|and|law)\b)|COPYRIGHT\b|\(c\)\s|©)/;

/** Splits a license text into its copyright lines (differ per package) and the remaining wording (shared). */
export function splitLicenseText(text) {
  const copyrights = [];
  const body = [];
  for (const line of text.split(/\r?\n/)) {
    if (COPYRIGHT_LINE.test(line)) {
      copyrights.push(line.trim());
    }
    else {
      body.push(line.trimEnd());
    }
  }
  return { copyrights, body: body.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

function packageUrl(name, homepage, versions) {
  const npm = `https://www.npmjs.com/package/${name}`;
  if (!homepage || versions.some(v => homepage.includes(v))) {
    return npm;
  }
  return homepage;
}

function licenseUrl(licenseId) {
  return SPDX_ID.test(licenseId) ? `https://spdx.org/licenses/${licenseId}.html` : 'https://spdx.org/licenses/';
}

/**
 * @param {object} input
 * @param {object} input.prod parsed `pnpm licenses list --json --prod` output
 * @param {string} input.repositoryUrl
 * @param {string} input.resetCss CSS of the shared reset file, inlined at the start of the page style
 * @param {{ page: string, block: string, item: string, anchorItem: string, text: string, copyright: string }} input.templates template sources
 * @param {(dir: string) => string} [input.readText] reads the license text of a package folder
 * @returns {string} the page HTML: one definition list entry per license (link) with its packages; below it one
 *   text section per license wording with the copyright lines of all packages that use it. A package with a text
 *   links to that section (anchor), any other to its homepage.
 */
export function generateLicensesHtml({ prod, repositoryUrl, resetCss, templates, readText = readLicenseText }) {
  const byLicense = new Map(); // licenseId -> Map(name -> { url, anchor })
  const sections = new Map(); // `${licenseId}\0${normalised body}` -> { id, licenseId, body, copyrights: Map(line -> Set(names)), names }
  for (const [licenseId, entries] of Object.entries(prod)) {
    if (!byLicense.has(licenseId)) {
      byLicense.set(licenseId, new Map());
    }
    for (const entry of entries) {
      if (byLicense.get(licenseId).has(entry.name)) {
        continue;
      }
      const text = (entry.paths ?? []).map(readText).find(Boolean)?.trim() ?? '';
      const url = packageUrl(entry.name, entry.homepage, entry.versions ?? []);
      let anchor = null;
      if (text !== '') {
        const { copyrights, body } = splitLicenseText(text);
        const key = `${licenseId}\0${body.replace(/\s+/g, ' ').toLowerCase()}`;
        if (!sections.has(key)) {
          sections.set(key, { id: `text-${sections.size + 1}`, licenseId, body, copyrights: new Map(), names: new Set() });
        }
        const section = sections.get(key);
        section.names.add(entry.name);
        for (const line of copyrights) {
          if (!section.copyrights.has(line)) {
            section.copyrights.set(line, new Set());
          }
          section.copyrights.get(line).add(entry.name);
        }
        anchor = section.id;
      }
      byLicense.get(licenseId).set(entry.name, { url, anchor });
    }
  }
  const ordered = [...byLicense.entries()].sort(([a, pa], [b, pb]) => pb.size - pa.size || a.localeCompare(b));
  const blocks = ordered.map(([licenseId, packages]) => render(templates.block, {
    licenseId,
    licenseUrl: licenseUrl(licenseId),
    packages: [...packages.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, { url, anchor }]) => (anchor
        ? render(templates.anchorItem, { name, anchor })
        : render(templates.item, { name, url })).trimEnd())
      .join('\n'),
  }));
  const textBlocks = [...sections.values()]
    .sort((a, b) => a.licenseId.localeCompare(b.licenseId) || b.names.size - a.names.size)
    .map(section => render(templates.text, {
      id: section.id,
      licenseId: section.licenseId,
      copyrights: [...section.copyrights.entries()]
        .map(([line, names]) => render(templates.copyright, { line, names: [...names].sort((a, b) => a.localeCompare(b)).join(', ') }).trimEnd())
        .join('\n'),
      text: section.body,
    }));
  return render(templates.page, {
    title: 'Licenses',
    repositoryUrl,
    resetCss,
    blocks: blocks.join('\n'),
    texts: textBlocks.join('\n'),
  });
}
