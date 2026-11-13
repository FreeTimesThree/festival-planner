/** Decided limits for login codes, rate limiting and sessions. Services take them from `deps.limits`. */
export const IDENTITY_LIMITS = {
  codeTtlMs: 5 * 60_000,
  maxAttempts: 5,
  requestsPerAddressPerHour: 12,
  minPauseMs: 60_000,
  requestsPerIpPerHour: 20,
  sessionTtlMs: 30 * 24 * 60 * 60_000,
  sessionTouchIntervalMs: 60 * 60_000,
  codeRetentionMs: 24 * 60 * 60_000,
} as const

/** Same keys, widened to numbers so tests can pass smaller values. */
export type IdentityLimits = { -readonly [K in keyof typeof IDENTITY_LIMITS]: number }
