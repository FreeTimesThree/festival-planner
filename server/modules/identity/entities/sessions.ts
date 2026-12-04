import { createHash } from 'node:crypto';

export function newToken(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type SessionState = 'expired' | { touch: boolean };

export function sessionState(
  session: { createdAt: Date, lastActiveAt: Date },
  now: Date,
  limits: { sessionTtlMs: number, sessionMaxAgeMs: number, sessionTouchIntervalMs: number },
): SessionState {
  if (now.getTime() - session.createdAt.getTime() >= limits.sessionMaxAgeMs) {
    return 'expired';
  }
  const idle = now.getTime() - session.lastActiveAt.getTime();
  if (idle >= limits.sessionTtlMs) {
    return 'expired';
  }
  return { touch: idle >= limits.sessionTouchIntervalMs };
}

/** Cookie lifetime in whole seconds (at least 1): the idle TTL, but never beyond the absolute cap. */
export function sessionCookieMaxAgeSeconds(
  createdAt: Date,
  now: Date,
  limits: { sessionTtlMs: number, sessionMaxAgeMs: number },
): number {
  const untilCap = createdAt.getTime() + limits.sessionMaxAgeMs - now.getTime();
  return Math.max(1, Math.floor(Math.min(limits.sessionTtlMs, untilCap) / 1000));
}

/** Base64url of 32 random bytes (43 characters, no padding). */
const TOKEN_PATTERN = /^[\w-]{43}$/;

export function isWellFormedToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}
