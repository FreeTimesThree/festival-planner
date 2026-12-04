import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { checkExternalUrls } from '../../scripts/lib/external-urls.mjs';

type Finding = { file: string, url: string };
type Entry = { host: string, reason: string };
const check = checkExternalUrls as (dir: string, allowlist: Entry[]) => { ok: boolean, findings: Finding[] };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'external-urls-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function put(name: string, content: string) {
  writeFileSync(join(dir, name), content);
}

function failsWith(url: string) {
  const result = check(dir, []);
  expect(result.ok).toBe(false);
  expect(result.findings.map(f => f.url)).toContain(url);
}

describe('check-external-urls', () => {
  it('fails on an external URL in a text file', () => {
    put('a.css', '@import "https://fonts.googleapis.com/css";');
    failsWith('https://fonts.googleapis.com/css');
  });
  it('passes with an allowlisted host', () => {
    put('a.js', 'const ns = "http://www.w3.org/2000/svg"');
    expect(check(dir, [{ host: 'www.w3.org', reason: 'namespace' }]).ok).toBe(true);
  });
  it('ignores non-text files', () => {
    put('a.png', 'https://example.com/x');
    put('a.txt', 'https://example.com/x');
    expect(check(dir, []).ok).toBe(true);
  });
  it('scans nested directories', () => {
    mkdirSync(join(dir, 'sub'));
    put('sub/a.json', '{"u":"https://example.com/x"}');
    failsWith('https://example.com/x');
  });
  it('passes an <a href> in html', () => {
    put('a.html', '<a href="https://example.com/x">x</a>');
    expect(check(dir, []).ok).toBe(true);
  });
  it.each([
    ['<link rel="stylesheet" href="https://example.com/x.css">', 'https://example.com/x.css'],
    ['<script src="https://example.com/x.js"></script>', 'https://example.com/x.js'],
    ['<img src="https://example.com/x.png">', 'https://example.com/x.png'],
    ['<img srcset=\'https://example.com/x.png 2x\'>', 'https://example.com/x.png'],
    ['<div style="background:url(https://example.com/x.png)"></div>', 'https://example.com/x.png'],
    ['<style>@font-face{src:url(https://example.com/x.woff2)}</style>', 'https://example.com/x.woff2'],
    ['<p>text</p><a href="https://ok.example/">a</a><img src=https://example.com/u.png>', 'https://example.com/u.png'],
  ])('fails on %s in html', (html, url) => {
    put('a.html', html);
    failsWith(url);
  });
  it('does not apply the anchor exemption to js', () => {
    put('a.js', 'const a = \'<a href="https://example.com/x">\'');
    failsWith('https://example.com/x');
  });
  it('passes URLs that are only text in <pre> or <p>', () => {
    put('a.html', '<pre>See https://www.gnu.org/licenses/ for details</pre><p>https://www.gnu.org/licenses/</p>');
    expect(check(dir, []).ok).toBe(true);
  });
  it('ignores URLs in html comments', () => {
    put('a.html', '<!-- <img src="https://example.com/x.png"> --><p>ok</p>');
    expect(check(dir, []).ok).toBe(true);
  });
});
