import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { render } from './render.mjs'

const TEXT_FILE = /^(licen[cs]e|copying)/i
const SPDX_ID = /^[A-Za-z0-9.+-]+$/

/** Reads the license text files of a package folder; empty string when there are none. */
export function readLicenseText(dir) {
  if (!existsSync(dir)) return ''
  const texts = readdirSync(dir)
    .filter(file => TEXT_FILE.test(file) && statSync(join(dir, file)).isFile())
    .sort()
    .map(file => readFileSync(join(dir, file), 'utf8').trim())
    .filter(Boolean)
  return texts.join('\n\n')
}

function packageUrl(name, homepage, versions) {
  const npm = `https://www.npmjs.com/package/${name}`
  if (!homepage || versions.some(v => homepage.includes(v))) return npm
  return homepage
}

function licenseUrl(licenseId) {
  return SPDX_ID.test(licenseId) ? `https://spdx.org/licenses/${licenseId}.html` : 'https://spdx.org/licenses/'
}

/**
 * @param {object} input
 * @param {object} input.prod parsed `pnpm licenses list --json --prod` output
 * @param {string} input.repositoryUrl
 * @param {string} input.resetCss CSS of the shared reset file, inlined at the start of the page style
 * @param {{ page: string, block: string, item: string }} input.templates template sources
 * @param {(dir: string) => string} [input.readText] reads the license text of a package folder
 * @returns {string} the page HTML
 */
export function generateLicensesHtml({ prod, repositoryUrl, resetCss, templates, readText = readLicenseText }) {
  const groups = new Map()
  const seen = new Set()
  for (const [licenseId, entries] of Object.entries(prod)) {
    for (const entry of entries) {
      if (seen.has(`${licenseId}\0${entry.name}`)) continue
      seen.add(`${licenseId}\0${entry.name}`)
      const text = (entry.paths ?? []).map(readText).find(Boolean)?.trim() ?? ''
      const key = `${licenseId}\0${text}`
      if (!groups.has(key)) groups.set(key, { licenseId, text, packages: [] })
      groups.get(key).packages.push({ name: entry.name, url: packageUrl(entry.name, entry.homepage, entry.versions ?? []) })
    }
  }
  const ordered = [...groups.values()].sort((a, b) =>
    Number(a.text === '') - Number(b.text === '') || a.licenseId.localeCompare(b.licenseId) || b.packages.length - a.packages.length)
  const blocks = ordered.map(group => render(templates.block, {
    licenseId: group.licenseId,
    licenseUrl: licenseUrl(group.licenseId),
    text: group.text === '' ? 'license text not found' : group.text,
    packages: group.packages
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(pkg => render(templates.item, pkg).trimEnd())
      .join('\n'),
  }))
  return render(templates.page, {
    title: 'Lizenzen / Licenses',
    repositoryUrl,
    resetCss,
    blocks: blocks.join('\n'),
  })
}
