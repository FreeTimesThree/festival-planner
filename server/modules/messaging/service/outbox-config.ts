const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const OUTBOX_CONFIG = {
  /** A row becomes `failed` after this many failed sends. */
  maxAttempts: 5,
  /** Wait after the 1st, 2nd, 3rd, 4th failure. */
  backoffMs: [1 * MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE],
  /** `sending` rows claimed longer ago than this are queued again. */
  stuckAfterMs: 10 * MINUTE,
  sentRetentionMs: 7 * DAY,
  failedRetentionMs: 30 * DAY,
} as const;
