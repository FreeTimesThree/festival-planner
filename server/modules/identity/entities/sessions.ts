import { createHash } from 'node:crypto'

export function newToken(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export type SessionState = 'expired' | { touch: boolean }

export function sessionState(
  session: { lastActiveAt: Date },
  now: Date,
  limits: { sessionTtlMs: number, sessionTouchIntervalMs: number },
): SessionState {
  const idle = now.getTime() - session.lastActiveAt.getTime()
  if (idle >= limits.sessionTtlMs) return 'expired'
  return { touch: idle >= limits.sessionTouchIntervalMs }
}
