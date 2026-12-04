import { ABUSE_SIGNAL, type AbuseSignal } from './entities/abuse-signals';

/** Window of the hourly request and mail-cap limits (shared by the services that check or reset them). */
export const HOUR_MS = 60 * 60_000;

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
  /** Wrong or missing code guesses per IP per hour before every attempt from it is refused. */
  verifyFailuresPerIpPerHour: 100,
  /** Shared public IPs (festival WiFi, carrier NAT) are normal, so the per-IP values are generous. */
  requestsPerIpPerHour: 600,
  /** Floor for the request-code response time, so known and unknown addresses answer alike. */
  minResponseMs: 300,
  /** Idle lifetime: a session unused for this long ends. */
  sessionTtlMs: 30 * 24 * 60 * 60_000,
  /** Absolute lifetime from sign-in, however active the session is. */
  sessionMaxAgeMs: 90 * 24 * 60 * 60_000,
  sessionTouchIntervalMs: 60 * 60_000,
  codeRetentionMs: 24 * 60 * 60_000,
} as const;

const TEN_MINUTES_MS = 10 * 60_000;

/**
 * Warning thresholds for the aggregated login signals (events within the window trigger one warning).
 * Deliberately low: login errors are expected to be rare.
 */
export const ABUSE_THRESHOLDS: Record<AbuseSignal, { count: number, windowMs: number }> = {
  [ABUSE_SIGNAL.CODE_LOCKED]: { count: 3, windowMs: TEN_MINUTES_MS },
  [ABUSE_SIGNAL.CODE_EXPIRED]: { count: 5, windowMs: TEN_MINUTES_MS },
  [ABUSE_SIGNAL.VERIFY_IP_LIMITED]: { count: 5, windowMs: TEN_MINUTES_MS },
  [ABUSE_SIGNAL.REQUEST_LIMITED]: { count: 20, windowMs: TEN_MINUTES_MS },
  [ABUSE_SIGNAL.MAIL_CAP_REACHED]: { count: 5, windowMs: TEN_MINUTES_MS },
  [ABUSE_SIGNAL.REQUEST_ERROR]: { count: 3, windowMs: TEN_MINUTES_MS },
};

/** Same keys, widened to numbers so tests can pass smaller values. */
export type IdentityLimits = { -readonly [K in keyof typeof IDENTITY_LIMITS]: number };
