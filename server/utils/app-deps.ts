import { randomBytes } from 'node:crypto'
import { createRateLimiter, IDENTITY_LIMITS, purgeExpired, realSleep, type IdentityDeps } from '#modules/identity'
import { createMailer } from '#modules/messaging'
import { createDb } from '../database'
import { createPool } from '../database/client'
import { createProxyWarningDetector, type ProxyWarningDetector } from './client-ip'
import { readAuthConfig, type AuthConfig } from './auth-config'

/** Everything the HTTP layer needs per request: the service deps and the settings that shape cookies, origin and IP handling. */
export interface AppRuntime {
  deps: IdentityDeps
  config: Pick<AuthConfig, 'baseUrl' | 'secureCookies' | 'trustProxy'>
  /** Null outside production: in development every request is local, which the detector would flag. */
  proxyWatch: ProxyWarningDetector | null
}

const PURGE_INTERVAL_MS = 60 * 60_000

/**
 * Purges expired codes and sessions once now and then hourly, until the job model is decided.
 * The timer is unreferenced so it never keeps the process alive; failures log only the error class.
 */
export function startPurgeJob(
  deps: Pick<IdentityDeps, 'db' | 'clock' | 'limits'>,
  purge: typeof purgeExpired = purgeExpired,
  intervalMs = PURGE_INTERVAL_MS,
): NodeJS.Timeout {
  const run = () => purge(deps).catch((err: unknown) => {
    console.error('Purge of expired data failed', { class: err instanceof Error ? err.constructor.name : typeof err })
  })
  void run()
  return setInterval(run, intervalMs).unref()
}

/** Composition root: builds the production dependencies from the environment and starts the purge job. */
export function buildAppRuntime(env: Record<string, string | undefined>): AppRuntime {
  const config = readAuthConfig(env)
  const clock = () => new Date()
  const deps: IdentityDeps = {
    db: createDb(createPool(env)),
    clock,
    mailer: createMailer(config.mail),
    limiter: createRateLimiter(clock),
    secret: config.secret,
    limits: { ...IDENTITY_LIMITS, ...config.limitOverrides },
    baseUrl: config.baseUrl,
    random: n => new Uint8Array(randomBytes(n)),
    sleep: realSleep,
  }
  startPurgeJob(deps)
  return {
    deps,
    config: { baseUrl: config.baseUrl, secureCookies: config.secureCookies, trustProxy: config.trustProxy },
    proxyWatch: config.mail.nodeEnv === 'production'
      ? createProxyWarningDetector({ trustProxy: config.trustProxy, log: message => console.warn(message) })
      : null,
  }
}

let runtime: AppRuntime | null = null

/** Memoised runtime; the one place where production dependencies are created. */
export function getAppRuntime(): AppRuntime {
  return (runtime ??= buildAppRuntime(process.env))
}

export const getAppDeps = (): IdentityDeps => getAppRuntime().deps

/** The single injection point for tests: replaces the runtime (null restores lazy production setup). */
export function setAppRuntimeForTests(replacement: AppRuntime | null): void {
  runtime = replacement
}
