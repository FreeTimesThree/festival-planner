import { randomBytes } from 'node:crypto';
import {
  ABUSE_THRESHOLDS, createAbuseSignals, createRateLimiter, formatSignalsSummary, IDENTITY_LIMITS, purgeExpired, realSleep,
  type AbuseSignals, type IdentityDeps,
} from '#modules/identity';
import { countLoginMailsSince, createMailRouterFromConfig } from '#modules/messaging';
import type pg from 'pg';
import { createDb } from '../database';
import { createPool } from '../database/client';
import { readDatabaseConfig } from '../database/config';
import { createPoolStats, type PoolCounters } from '../database/pool-stats';
import { createProxyWarningDetector, type ProxyWarningDetector } from './client-ip';
import { readAuthConfig, type AuthConfig } from './auth-config';

/** Everything the HTTP layer needs per request: the service deps and the settings that shape cookies, origin and IP handling. */
export interface AppRuntime {
  deps: IdentityDeps
  config: Pick<AuthConfig, 'baseUrl' | 'secureCookies' | 'trustProxy'>
  /** Null outside production: in development every request is local, which the detector would flag. */
  proxyWatch: ProxyWarningDetector | null
}

const PURGE_INTERVAL_MS = 60 * 60_000;
const SUMMARY_INTERVAL_MS = 60 * 60_000;
const POOL_SAMPLE_INTERVAL_MS = 1000;
const POOL_SAMPLES_PER_REPORT = 3600;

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
    console.error('Purge of expired data failed', { class: err instanceof Error ? err.constructor.name : typeof err });
  });
  void run();
  return setInterval(run, intervalMs).unref();
}

/**
 * Logs the counters of the last hour once per hour, only when at least one is above zero.
 * Unreferenced timer, like the purge job. The line carries counters only.
 */
export function startSignalsSummary(
  signals: Pick<AbuseSignals, 'summary'>,
  log: (line: string) => void = line => console.warn(line),
  intervalMs = SUMMARY_INTERVAL_MS,
): NodeJS.Timeout {
  return setInterval(() => {
    const summary = signals.summary();
    if (Object.values(summary.counts).some(count => count > 0)) {
      log(formatSignalsSummary(summary));
    }
  }, intervalMs).unref();
}

/**
 * Samples the pool counters every second and logs the peaks of the last hour (3,600 samples).
 * Unreferenced timer, like the other hourly jobs.
 */
export function startPoolStats(
  pool: PoolCounters,
  max: number,
  log: { warn: (line: string) => void, info: (line: string) => void } = { warn: line => console.warn(line), info: line => console.info(line) },
  intervalMs = POOL_SAMPLE_INTERVAL_MS,
): NodeJS.Timeout {
  const stats = createPoolStats({ pool, max, log });
  let samples = 0;
  return setInterval(() => {
    stats.sample();
    if (++samples % POOL_SAMPLES_PER_REPORT === 0) {
      stats.report();
    }
  }, intervalMs).unref();
}

/** Composition root: builds the production dependencies from the environment and starts the purge job, the hourly signals summary and the pool statistics. `pool` is injectable for tests. */
export function buildAppRuntime(env: Record<string, string | undefined>, pool: pg.Pool = createPool(env)): AppRuntime {
  const config = readAuthConfig(env);
  const clock = () => new Date();
  const db = createDb(pool);
  const deps: IdentityDeps = {
    db,
    clock,
    mailer: createMailRouterFromConfig(config.mail, db, { clock }),
    loginMails: { perHour: config.mail.loginCodesPerHour, countSince: since => countLoginMailsSince(db, since) },
    limiter: createRateLimiter(clock),
    signals: createAbuseSignals({ now: clock, log: line => console.warn(line), thresholds: ABUSE_THRESHOLDS }),
    secret: config.secret,
    limits: { ...IDENTITY_LIMITS, ...config.limitOverrides },
    baseUrl: config.baseUrl,
    random: n => new Uint8Array(randomBytes(n)),
    sleep: realSleep,
  };
  startPurgeJob(deps);
  startSignalsSummary(deps.signals);
  startPoolStats(pool, readDatabaseConfig(env).poolMax);
  return {
    deps,
    config: { baseUrl: config.baseUrl, secureCookies: config.secureCookies, trustProxy: config.trustProxy },
    proxyWatch: config.mail.nodeEnv === 'production'
      ? createProxyWarningDetector({ trustProxy: config.trustProxy, log: message => console.warn(message) })
      : null,
  };
}

let runtime: AppRuntime | null = null;

/** Memoised runtime; the one place where production dependencies are created. */
export function getAppRuntime(): AppRuntime {
  return (runtime ??= buildAppRuntime(process.env));
}

export const getAppDeps = (): IdentityDeps => getAppRuntime().deps;

/** The single injection point for tests: replaces the runtime (null restores lazy production setup). */
export function setAppRuntimeForTests(replacement: AppRuntime | null): void {
  runtime = replacement;
}
