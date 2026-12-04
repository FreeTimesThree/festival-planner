import { createHmac, timingSafeEqual } from 'node:crypto';
import { CODE_LENGTH, CROCKFORD_ALPHABET } from '#shared/domain';

// The pure code helpers live in shared/ (the login page uses them too); re-exported for the module.
export { CODE_LENGTH, CROCKFORD_ALPHABET, formatCode, normalizeCode } from '#shared/domain';

/** First 8 bytes, each mapped with `byte & 31` (256 is a multiple of 32: no modulo bias). */
export function codeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < CODE_LENGTH) {
    throw new RangeError(`Need at least ${CODE_LENGTH} bytes`);
  }
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CROCKFORD_ALPHABET[bytes[i]! & 31];
  }
  return code;
}

export function hashCode(secret: string, address: string, code: string): string {
  return createHmac('sha256', secret).update(`${address}\n${code}`).digest('hex');
}

export function codesEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export interface CodeState {
  expiresAt: Date
  attempts: number
  consumedAt: Date | null
  invalidatedAt: Date | null
}

export function codeIsExpired(code: Pick<CodeState, 'expiresAt'>, now: Date): boolean {
  return now.getTime() >= code.expiresAt.getTime();
}

export function codeIsLocked(code: Pick<CodeState, 'attempts'>, limits: { maxAttempts: number }): boolean {
  return code.attempts >= limits.maxAttempts;
}

export function isCodeOpen(code: CodeState, now: Date, limits: { maxAttempts: number }): boolean {
  return code.consumedAt === null
    && code.invalidatedAt === null
    && !codeIsExpired(code, now)
    && !codeIsLocked(code, limits);
}
