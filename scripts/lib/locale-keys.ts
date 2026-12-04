export type LocaleDiff = {
  missingInB: string[]
  extraInB: string[]
  placeholderMismatch: { key: string, a: string[], b: string[] }[]
};

type Messages = { [key: string]: string | Messages };

function flatten(messages: Messages, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(messages)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out.set(key, v);
    }
    else {
      for (const [fk, fv] of flatten(v, key)) {
        out.set(fk, fv);
      }
    }
  }
  return out;
}

function placeholders(value: string): string[] {
  return [...new Set([...value.matchAll(/\{\s*([^}\s]+)\s*\}/g)].map(m => m[1]!))].sort();
}

/** Compares flattened keys and `{placeholder}` names of two locale files (a is the reference). */
export function diffLocaleKeys(a: Messages, b: Messages): LocaleDiff {
  const fa = flatten(a);
  const fb = flatten(b);
  const placeholderMismatch: LocaleDiff['placeholderMismatch'] = [];
  for (const [key, va] of fa) {
    const vb = fb.get(key);
    if (vb === undefined) {
      continue;
    }
    const pa = placeholders(va);
    const pb = placeholders(vb);
    if (pa.join() !== pb.join()) {
      placeholderMismatch.push({ key, a: pa, b: pb });
    }
  }
  return {
    missingInB: [...fa.keys()].filter(k => !fb.has(k)),
    extraInB: [...fb.keys()].filter(k => !fa.has(k)),
    placeholderMismatch,
  };
}

export { flatten as flattenLocale };
