import { normalizeAddress } from '#shared/schemas/address';
import type { ObjectValues } from '#shared/types';
import { ABUSE_SIGNAL, codeIsExpired, codeIsLocked, codesEqual, hashCode, hashToken, ipLimiterKey, newToken, normalizeCode } from '../entities';
import { consumeCode, findOrCreateEligiblePerson, incrementAttempts, insertSession, lockNewestOpenCode } from '../outbound';
import type { IdentityDeps } from './deps';

const TOKEN_BYTES = 32;

/** Failure reasons for tests and operators; the HTTP layer answers all of them identically. */
export const VERIFY_FAILURE = {
  MALFORMED: 'malformed',
  NO_OPEN_CODE: 'no_open_code',
  EXPIRED: 'expired',
  LOCKED: 'locked',
  WRONG_CODE: 'wrong_code',
  RATE_LIMITED: 'rate_limited',
  NOT_ELIGIBLE: 'not_eligible',
} as const;
export type VerifyFailure = ObjectValues<typeof VERIFY_FAILURE>;

/** `ip` is required: `null` skips the per-IP failure limit and is meant only for tests and scripts. */
export interface VerifyCodeInput { address: string, code: string, ip: string | null }

export type VerifyCodeResult
  = | { ok: true, token: string, personId: string, sessionId: string }
    | { ok: false, reason: VerifyFailure };

export type VerifyCodeDeps = Pick<IdentityDeps, 'db' | 'clock' | 'secret' | 'limits' | 'random' | 'limiter' | 'signals'>;

const fail = (reason: VerifyFailure): VerifyCodeResult => ({ ok: false, reason });

const HOUR_MS = 60 * 60_000;
const COUNTED_FAILURES: ReadonlySet<VerifyFailure> = new Set([VERIFY_FAILURE.WRONG_CODE, VERIFY_FAILURE.NO_OPEN_CODE]);

/**
 * Failures are returned, never thrown: the transaction must commit so that a wrong guess keeps
 * its attempt increment. The raw token is returned once and only its hash is stored.
 * Only guesses count against the IP (`verifyfail:` key): wrong and missing codes. Expired, locked, malformed,
 * not-eligible and successes do not, so a late mail cannot lock a shared network out.
 */
export async function verifyCode(deps: VerifyCodeDeps, input: VerifyCodeInput): Promise<VerifyCodeResult> {
  // The source key is opaque and in-memory only; the signals never log it.
  const source = input.ip === null ? null : ipLimiterKey(input.ip);
  const failKey = source === null ? null : `verifyfail:${source}`;
  if (failKey && !deps.limiter.peek(failKey, { max: deps.limits.verifyFailuresPerIpPerHour, windowMs: HOUR_MS }).allowed) {
    deps.signals.record(ABUSE_SIGNAL.VERIFY_IP_LIMITED, source);
    return fail(VERIFY_FAILURE.RATE_LIMITED);
  }
  const { result, justLocked } = await attempt(deps, input);
  if (!result.ok && failKey && COUNTED_FAILURES.has(result.reason)) {
    deps.limiter.hit(failKey, HOUR_MS);
  }
  // After the commit; once per code: only the guess that brought `attempts` up to the maximum.
  if (justLocked) {
    deps.signals.record(ABUSE_SIGNAL.CODE_LOCKED, source);
  }
  if (!result.ok && result.reason === VERIFY_FAILURE.EXPIRED) {
    deps.signals.record(ABUSE_SIGNAL.CODE_EXPIRED, source);
  }
  return result;
}

async function attempt(deps: VerifyCodeDeps, input: VerifyCodeInput): Promise<{ result: VerifyCodeResult, justLocked: boolean }> {
  const address = normalizeAddress(input.address);
  const code = normalizeCode(input.code);
  if (!address || !code) {
    return { result: fail(VERIFY_FAILURE.MALFORMED), justLocked: false };
  }

  return deps.db.transaction(async (tx): Promise<{ result: VerifyCodeResult, justLocked: boolean }> => {
    const done = (result: VerifyCodeResult, justLocked = false) => ({ result, justLocked });
    const row = await lockNewestOpenCode(tx, address);
    // After the lock wait: a request that waited on the row lock must be judged at the real time.
    const now = deps.clock();
    if (!row) {
      return done(fail(VERIFY_FAILURE.NO_OPEN_CODE));
    }
    if (codeIsExpired(row, now)) {
      return done(fail(VERIFY_FAILURE.EXPIRED));
    }
    if (codeIsLocked(row, deps.limits)) {
      return done(fail(VERIFY_FAILURE.LOCKED));
    }

    if (!codesEqual(hashCode(deps.secret, address, code), row.codeHash)) {
      const attempts = await incrementAttempts(tx, row.id);
      return done(fail(VERIFY_FAILURE.WRONG_CODE), attempts >= deps.limits.maxAttempts);
    }

    await consumeCode(tx, row.id, now);
    const personId = await findOrCreateEligiblePerson(tx, address);
    // The code stays consumed: eligibility was lost after the request (for example allowlist removal).
    if (!personId) {
      return done(fail(VERIFY_FAILURE.NOT_ELIGIBLE));
    }

    const token = newToken(deps.random(TOKEN_BYTES));
    const sessionId = await insertSession(tx, { personId, tokenHash: hashToken(token), now });
    return done({ ok: true, token, personId, sessionId });
  });
}
