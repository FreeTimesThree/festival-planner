import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const TEXT_EXTENSIONS = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);
const URL_PATTERN = /https?:\/\/[^\s"'<>)\\`]+/gi;

export function findUrls(text) {
  return text.match(URL_PATTERN) ?? [];
}

/**
 * Walks an HTML string with a small tag tokenizer and returns the URLs that count as browser requests:
 * all attribute values (except the href of <a>) and the content of <style> and <script> blocks.
 * Visible text, comments and <a href> are ignored.
 */
export function findHtmlUrls(html) {
  const urls = [];
  const length = html.length;
  let i = 0;
  while (i < length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      break;
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? length : end + 3;
      continue;
    }
    const nameMatch = /^<([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 64));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    let p = lt + nameMatch[0].length;
    // attributes
    while (p < length) {
      while (p < length && /[\s/]/.test(html[p])) {
        p++;
      }
      if (p >= length || html[p] === '>') {
        break;
      }
      let nameEnd = p;
      while (nameEnd < length && !/[\s=/>]/.test(html[nameEnd])) {
        nameEnd++;
      }
      const attr = html.slice(p, nameEnd).toLowerCase();
      p = nameEnd;
      while (p < length && /\s/.test(html[p])) {
        p++;
      }
      let value = '';
      if (html[p] === '=') {
        p++;
        while (p < length && /\s/.test(html[p])) {
          p++;
        }
        const quote = html[p];
        if (quote === '"' || quote === '\'') {
          const end = html.indexOf(quote, p + 1);
          const stop = end === -1 ? length : end;
          value = html.slice(p + 1, stop);
          p = stop + 1;
        }
        else {
          let end = p;
          while (end < length && !/[\s>]/.test(html[end])) {
            end++;
          }
          value = html.slice(p, end);
          p = end;
        }
      }
      if (!(tag === 'a' && attr === 'href')) {
        urls.push(...findUrls(value));
      }
    }
    i = p + 1;
    if (tag === 'style' || tag === 'script') {
      const close = html.toLowerCase().indexOf(`</${tag}`, i);
      const end = close === -1 ? length : close;
      urls.push(...findUrls(html.slice(i, end)));
      i = end;
    }
  }
  return urls;
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    }
    else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  }
  catch {
    return null;
  }
}

/** allowlist: array of { host, reason }. Returns { ok, findings: [{ file, url, host }] }. */
export function checkExternalUrls(dir, allowlist) {
  const allowed = new Set(allowlist.map(entry => entry.host.toLowerCase()));
  const findings = [];
  for (const file of walk(dir)) {
    const ext = extname(file).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) {
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const urls = ext === '.html' ? findHtmlUrls(text) : findUrls(text);
    for (const url of urls) {
      const host = hostOf(url);
      if (host !== null && allowed.has(host)) {
        continue;
      }
      findings.push({ file: relative(dir, file), url, host });
    }
  }
  return { ok: findings.length === 0, findings };
}
