import type { Database } from '../../../database';
import type { Mailer } from '#modules/messaging';
import type { IdentityLimits } from '../config';
import type { AbuseSignals, createRateLimiter } from '../entities';

export type RateLimiter = ReturnType<typeof createRateLimiter>;

/** Dependencies of the identity services; later tasks may take a `Pick` of it. */
export interface IdentityDeps {
  db: Database
  clock: () => Date
  mailer: Mailer
  limiter: RateLimiter
  /** Global cap of login-code mails per hour over all addresses; `countSince` counts those already attempted (all processes). */
  loginMails: { perHour?: number, countSince: (since: Date) => Promise<number> }
  /** Aggregated in-memory abuse counters (fixed warning lines, no identifiers). */
  signals: AbuseSignals
  /** HMAC secret for code hashes. Session tokens are plain SHA-256 (they carry 256 bits of randomness). */
  secret: string
  limits: IdentityLimits
  /** Public base URL used in mail links. */
  baseUrl: string
  /** Random bytes source (crypto in production, fixed in tests). */
  random: (n: number) => Uint8Array
  /** Waits for the given milliseconds (`realSleep` in production, a fake in tests). */
  sleep: (ms: number) => Promise<void>
}

export const realSleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
