import type { Database } from '../../../database'
import type { Mailer } from '#modules/messaging'
import type { IdentityLimits } from '../config'
import type { createRateLimiter } from '../entities'

export type RateLimiter = ReturnType<typeof createRateLimiter>

/** Dependencies of the identity services; later tasks may take a `Pick` of it. */
export interface IdentityDeps {
  db: Database
  clock: () => Date
  mailer: Mailer
  limiter: RateLimiter
  /** HMAC secret for code and token hashes. */
  secret: string
  limits: IdentityLimits
  /** Public base URL used in mail links. */
  baseUrl: string
  /** Random bytes source (crypto in production, fixed in tests). */
  random: (n: number) => Uint8Array
}
