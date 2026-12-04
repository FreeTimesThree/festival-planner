export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;

export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Canonical 8-character code, or null. Ignores case, spaces and hyphens; O is 0, I and L are 1. */
export function normalizeCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (code.length !== CODE_LENGTH) {
    return null;
  }
  for (const char of code) {
    if (!CROCKFORD_ALPHABET.includes(char)) {
      return null;
    }
  }
  return code;
}
