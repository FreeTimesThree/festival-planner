import { DEFAULT_LOCALE, isLocale, type Locale } from '#shared/domain/locale'
import { normalizeAddress } from '#shared/schemas/address'
import { ValidationError } from '#shared/errors'
import { buildLoginCodeMail, MAIL_PRIORITY, MAIL_STATUS } from '#modules/messaging'
import { codeFromBytes, formatCode, hashCode, ipLimiterKey, TooManyRequestsError } from '../entities'
import { findKnownAddress, hasOpenCodeCreatedSince, insertLoginCode, invalidateOpenCodes, lockAddress } from '../outbound'
import type { IdentityDeps } from './deps'

const HOUR_MS = 60 * 60_000
const MAX_DRAWS = 5

/** `ip` is required: `null` skips the per-IP limit and is meant only for tests and scripts. */
export interface RequestCodeInput { address: string, ip: string | null, locale?: Locale }

/**
 * Budget choice: the limiter records a hit on every allowed check and nothing on a refused one.
 * Checks run IP, pause, hourly, so a refusal records nothing for the keys after it and never more
 * than one hit per key and call. The IP goes first so a flood from one IP cannot burn the budgets
 * of victim addresses. Known and unknown addresses take the same path.
 */
function enforceLimits(deps: IdentityDeps, address: string, ip: string | null): void {
  const { limiter, limits } = deps
  const checks = [
    ...(ip === null ? [] : [{ key: `ip:${ipLimiterKey(ip)}`, max: limits.requestsPerIpPerHour, windowMs: HOUR_MS }]),
    { key: `pause:${address}`, max: 1, windowMs: limits.minPauseMs },
    { key: `hour:${address}`, max: limits.requestsPerAddressPerHour, windowMs: HOUR_MS },
  ]
  for (const { key, max, windowMs } of checks) {
    const result = limiter.check(key, { max, windowMs })
    if (!result.allowed) throw new TooManyRequestsError(result.retryAfterMs)
  }
}

/** Known person locale if valid, else the request locale if valid, else the default. */
function mailLocale(stored: unknown, requested: unknown): Locale {
  if (isLocale(stored)) return stored
  if (isLocale(requested)) return requested
  return DEFAULT_LOCALE
}

/**
 * Creates and mails a code unless a fresh one exists or the mail cap is reached; both give the
 * same answer to the caller, who never learns which case applied.
 */
async function issueCode(deps: IdentityDeps, address: string, requestLocale: unknown): Promise<void> {
  const known = await findKnownAddress(deps.db, address)
  if (!known.known) return

  const code = await deps.db.transaction(async (tx) => {
    await lockAddress(tx, address)
    // The clock is read after the lock wait so "fresh" and the expiry refer to the real creation time.
    const now = deps.clock()
    if (await hasOpenCodeCreatedSince(tx, address, now, new Date(now.getTime() - deps.limits.freshCodeWindowMs))) return null
    const cap = deps.limiter.check(`mail:${address}`, { max: deps.limits.mailsPerAddressPerHour, windowMs: HOUR_MS })
    if (!cap.allowed) return null

    await invalidateOpenCodes(tx, address, now)
    for (let i = 0; i < MAX_DRAWS; i++) {
      const candidate = codeFromBytes(deps.random(8))
      const stored = await insertLoginCode(tx, {
        address,
        codeHash: hashCode(deps.secret, address, candidate),
        expiresAt: new Date(now.getTime() + deps.limits.codeTtlMs),
        createdAt: now,
      })
      if (stored) return candidate
    }
    throw new Error('login code: no free code after 5 draws')
  })
  if (code === null) return

  const mail = buildLoginCodeMail({
    to: address,
    code: formatCode(code),
    baseUrl: deps.baseUrl,
    locale: mailLocale(known.locale, requestLocale),
    validMinutes: Math.round(deps.limits.codeTtlMs / 60_000),
  })
  const result = await deps.mailer.send(mail, { priority: MAIL_PRIORITY.IMMEDIATE })
  // Only a fixed text: the mailer's reason could contain the address.
  if (result.status === MAIL_STATUS.FAILED) console.warn('login code mail failed')
}

export async function requestCode(deps: IdentityDeps, input: RequestCodeInput): Promise<{ accepted: true }> {
  const address = normalizeAddress(input.address)
  if (!address) {
    throw new ValidationError([{ code: 'custom', path: ['address'], message: 'invalid_address', input: input.address }])
  }
  enforceLimits(deps, address, input.ip)

  try {
    await issueCode(deps, address, input.locale)
  }
  catch (error) {
    // Neutral on purpose: an error must not tell known from unknown addresses. Fixed text, class name
    // only: messages of database and mail errors can contain the address.
    console.warn(`login code request failed: ${error instanceof Error ? error.constructor.name : 'unknown error'}`)
  }
  return { accepted: true }
}
