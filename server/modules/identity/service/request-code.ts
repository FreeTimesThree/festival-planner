import { DEFAULT_LOCALE, type Locale } from '#shared/domain/locale'
import { normalizeAddress } from '#shared/schemas/address'
import { ValidationError } from '#shared/errors'
import { buildLoginCodeMail, MAIL_PRIORITY, MAIL_STATUS } from '#modules/messaging'
import { codeFromBytes, formatCode, hashCode, TooManyRequestsError } from '../entities'
import { findKnownAddress, insertLoginCode, invalidateOpenCodes } from '../outbound'
import type { IdentityDeps } from './deps'

const HOUR_MS = 60 * 60_000
const MAX_DRAWS = 5

export interface RequestCodeInput { address: string, ip?: string, locale?: Locale }

/**
 * Budget choice: the limiter records a hit on every allowed check and nothing on a refused one.
 * Checks run IP, pause, hourly, so a refusal records nothing for the keys after it and never more
 * than one hit per key and call. The IP goes first so a flood from one IP cannot burn the budgets
 * of victim addresses. Known and unknown addresses take the same path.
 */
function enforceLimits(deps: IdentityDeps, address: string, ip: string | undefined): void {
  const { limiter, limits } = deps
  const checks = [
    ...(ip ? [{ key: `ip:${ip}`, max: limits.requestsPerIpPerHour, windowMs: HOUR_MS }] : []),
    { key: `pause:${address}`, max: 1, windowMs: limits.minPauseMs },
    { key: `hour:${address}`, max: limits.requestsPerAddressPerHour, windowMs: HOUR_MS },
  ]
  for (const { key, max, windowMs } of checks) {
    const result = limiter.check(key, { max, windowMs })
    if (!result.allowed) throw new TooManyRequestsError(result.retryAfterMs)
  }
}

export async function requestCode(deps: IdentityDeps, input: RequestCodeInput): Promise<{ accepted: true }> {
  const address = normalizeAddress(input.address)
  if (!address) {
    throw new ValidationError([{ code: 'custom', path: ['address'], message: 'invalid_address', input: input.address }])
  }
  enforceLimits(deps, address, input.ip)

  const known = await findKnownAddress(deps.db, address)
  if (!known.known) return { accepted: true }

  const now = deps.clock()
  const code = await deps.db.transaction(async (tx) => {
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

  const mail = buildLoginCodeMail({
    to: address,
    code: formatCode(code),
    baseUrl: deps.baseUrl,
    locale: known.locale ?? input.locale ?? DEFAULT_LOCALE,
    validMinutes: Math.round(deps.limits.codeTtlMs / 60_000),
  })
  const result = await deps.mailer.send(mail, { priority: MAIL_PRIORITY.IMMEDIATE })
  // Only a fixed text: the mailer's reason could contain the address.
  if (result.status === MAIL_STATUS.FAILED) console.warn('login code mail failed')
  return { accepted: true }
}
