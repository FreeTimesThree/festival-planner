/**
 * Minimal template renderer. `{{name}}` is HTML-escaped, `{{{name}}}` is inserted as is.
 * Throws on a placeholder without a value and on a value without a placeholder.
 */
export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;');
}

export function render(template, values) {
  const used = new Set();
  const out = template.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, raw, escaped) => {
    const key = raw ?? escaped;
    if (!Object.hasOwn(values, key)) {
      throw new Error(`Template placeholder without value: ${key}`);
    }
    used.add(key);
    return raw ? String(values[key]) : escapeHtml(values[key]);
  });
  const unused = Object.keys(values).filter(key => !used.has(key));
  if (unused.length > 0) {
    throw new Error(`Template values without placeholder: ${unused.join(', ')}`);
  }
  return out;
}
