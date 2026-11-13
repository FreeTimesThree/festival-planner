import { createHmac, timingSafeEqual } from 'node:crypto'

export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 8

/** First 8 bytes, each mapped with `byte & 31` (256 is a multiple of 32: no modulo bias). */
export function codeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < CODE_LENGTH) throw new RangeError(`Need at least ${CODE_LENGTH} bytes`)
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CROCKFORD_ALPHABET[bytes[i]! & 31]
  return code
}

export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** Canonical 8-character code, or null. Ignores case, spaces and hyphens; O is 0, I and L are 1. */
export function normalizeCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (code.length !== CODE_LENGTH) return null
  for (const char of code) if (!CROCKFORD_ALPHABET.includes(char)) return null
  return code
}

export function hashCode(secret: string, address: string, code: string): string {
  return createHmac('sha256', secret).update(`${address}\n${code}`).digest('hex')
}

export function codesEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
}

export interface CodeState {
  expiresAt: Date
  attempts: number
  consumedAt: Date | null
  invalidatedAt: Date | null
}

export function codeIsExpired(code: Pick<CodeState, 'expiresAt'>, now: Date): boolean {
  return now.getTime() >= code.expiresAt.getTime()
}

export function codeIsLocked(code: Pick<CodeState, 'attempts'>, limits: { maxAttempts: number }): boolean {
  return code.attempts >= limits.maxAttempts
}

export function isCodeOpen(code: CodeState, now: Date, limits: { maxAttempts: number }): boolean {
  return code.consumedAt === null
    && code.invalidatedAt === null
    && !codeIsExpired(code, now)
    && !codeIsLocked(code, limits)
}
