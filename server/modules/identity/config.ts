/** Decided limits for login codes, rate limiting and sessions. Services take them from `deps.limits`. */
export const IDENTITY_LIMITS = {
  codeTtlMs: 5 * 60_000,
  maxAttempts: 5,
  requestsPerAddressPerHour: 12,
  minPauseMs: 60_000,
  /** An open code younger than this is not replaced by a new request (stops invalidation griefing). */
  freshCodeWindowMs: 2 * 60_000,
  /** Codes mailed per address per hour (checked only when a new code would be created). */
  mailsPerAddressPerHour: 3,
  /** Failed verifications per IP per hour before every attempt from it is refused. */
  verifyFailuresPerIpPerHour: 30,
  requestsPerIpPerHour: 20,
  /** Floor for the request-code response time, so known and unknown addresses answer alike. */
  minResponseMs: 300,
  sessionTtlMs: 30 * 24 * 60 * 60_000,
  sessionTouchIntervalMs: 60 * 60_000,
  codeRetentionMs: 24 * 60 * 60_000,
} as const

/** Same keys, widened to numbers so tests can pass smaller values. */
export type IdentityLimits = { -readonly [K in keyof typeof IDENTITY_LIMITS]: number }
