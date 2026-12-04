import { describe, expect, it } from 'vitest';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import {
  CROCKFORD_ALPHABET, ROLE, InvalidCodeError, TooManyRequestsError, UnauthenticatedError, ForbiddenError,
  codeFromBytes, codeIsExpired, codeIsLocked, codesEqual, ipLimiterKey, createRateLimiter, formatCode, hasRole, hashCode, hashToken, isCodeOpen,
  newToken, normalizeCode, sessionCookieMaxAgeSeconds, sessionState,
} from '#modules/identity/entities';

const limits = IDENTITY_LIMITS;
const T0 = new Date('2026-06-01T12:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

describe('codes', () => {
  it('alphabet has 32 unique symbols without I L O U', () => {
    expect(CROCKFORD_ALPHABET).toHaveLength(32);
    expect(new Set(CROCKFORD_ALPHABET).size).toBe(32);
    for (const c of 'ILOU') {
      expect(CROCKFORD_ALPHABET).not.toContain(c);
    }
  });

  it('codeFromBytes is unbiased over all byte values and has length 8', () => {
    const counts = new Map<string, number>();
    for (let b = 0; b < 256; b++) {
      const code = codeFromBytes(new Uint8Array(8).fill(b));
      expect(code).toHaveLength(8);
      for (const c of code) {
        counts.set(c, (counts.get(c) ?? 0) + 1);
      }
      counts.set('first:' + code[0], (counts.get('first:' + code[0]) ?? 0) + 1);
    }
    for (const symbol of CROCKFORD_ALPHABET) {
      expect(counts.get('first:' + symbol)).toBe(8);
    }
  });

  it('codeFromBytes uses only the first 8 bytes', () => {
    expect(codeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 255, 255]))).toBe('01234567');
  });

  it('formatCode groups in 4-4', () => {
    expect(formatCode('K7QM4TXD')).toBe('K7QM-4TXD');
  });

  it('normalizeCode ignores case, spaces and hyphens', () => {
    expect(normalizeCode('k7qm 4txd')).toBe('K7QM4TXD');
    expect(normalizeCode('K7QM-4TXD')).toBe('K7QM4TXD');
    expect(normalizeCode(' k7qm-4txd ')).toBe('K7QM4TXD');
  });

  it('normalizeCode maps O to 0 and I, L to 1', () => {
    expect(normalizeCode('OOOO-0000')).toBe('00000000');
    expect(normalizeCode('IIII-LLLL')).toBe('11111111');
    expect(normalizeCode('ilo1-0oLI')).toBe('11010011');
  });

  it.each([
    ['7 chars', 'K7QM4TX'],
    ['9 chars', 'K7QM4TXDA'],
    ['U', 'K7QM-4TXU'],
    ['symbol', 'K7QM-4TX!'],
    ['empty', ''],
  ])('normalizeCode rejects %s', (_n, input) => {
    expect(normalizeCode(input)).toBeNull();
  });

  it('hashCode is stable and differs per secret, address and code', () => {
    const h = hashCode('s', 'a@x.de', 'K7QM4TXD');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCode('s', 'a@x.de', 'K7QM4TXD')).toBe(h);
    expect(hashCode('s', 'b@x.de', 'K7QM4TXD')).not.toBe(h);
    expect(hashCode('t', 'a@x.de', 'K7QM4TXD')).not.toBe(h);
    expect(hashCode('s', 'a@x.de', 'K7QM4TXE')).not.toBe(h);
  });

  it('codesEqual', () => {
    const a = hashCode('s', 'a@x.de', 'K7QM4TXD');
    expect(codesEqual(a, hashCode('s', 'a@x.de', 'K7QM4TXD'))).toBe(true);
    expect(codesEqual(a, hashCode('s', 'a@x.de', 'K7QM4TXE'))).toBe(false);
    expect(codesEqual(a, a.slice(0, 62))).toBe(false);
  });

  it('isCodeOpen at the boundaries', () => {
    const base = { expiresAt: at(1000), attempts: 0, consumedAt: null, invalidatedAt: null };
    expect(isCodeOpen(base, at(999), limits)).toBe(true);
    expect(isCodeOpen(base, at(1000), limits)).toBe(false);
    expect(isCodeOpen({ ...base, attempts: 4 }, at(0), limits)).toBe(true);
    expect(isCodeOpen({ ...base, attempts: 5 }, at(0), limits)).toBe(false);
    expect(isCodeOpen({ ...base, consumedAt: at(0) }, at(0), limits)).toBe(false);
    expect(isCodeOpen({ ...base, invalidatedAt: at(0) }, at(0), limits)).toBe(false);
  });
});

describe('code rules', () => {
  it('codeIsExpired: expired exactly at expiresAt', () => {
    expect(codeIsExpired({ expiresAt: at(1000) }, at(999))).toBe(false);
    expect(codeIsExpired({ expiresAt: at(1000) }, at(1000))).toBe(true);
  });
  it('codeIsLocked: locked at maxAttempts', () => {
    expect(codeIsLocked({ attempts: 4 }, limits)).toBe(false);
    expect(codeIsLocked({ attempts: 5 }, limits)).toBe(true);
  });
});

describe('ipLimiterKey', () => {
  it('keeps IPv4 and unwraps IPv4-mapped IPv6', () => {
    expect(ipLimiterKey('1.2.3.4')).toBe('1.2.3.4');
    expect(ipLimiterKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(ipLimiterKey('::FFFF:1.2.3.4')).toBe('1.2.3.4');
    expect(ipLimiterKey('::ffff:102:304')).toBe('1.2.3.4');
  });
  it('reduces IPv6 to its /64', () => {
    expect(ipLimiterKey('2001:db8:1:2::1')).toBe(ipLimiterKey('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    expect(ipLimiterKey('2001:db8:1:2::1')).not.toBe(ipLimiterKey('2001:db8:1:3::1'));
    expect(ipLimiterKey('2001:DB8:1:2::1')).toBe(ipLimiterKey('2001:db8:1:2::2'));
    expect(ipLimiterKey('::1')).not.toBe(ipLimiterKey('2001:db8::1'));
  });
  it('gives one shared key to anything that is not an IP', () => {
    expect(ipLimiterKey('a.b.c.d')).toBe('invalid');
    expect(ipLimiterKey('x'.repeat(200))).toBe('invalid');
    expect(ipLimiterKey('')).toBe('invalid');
    expect(ipLimiterKey('999.1.1.1')).toBe('invalid');
  });
});

describe('sessions', () => {
  it('newToken is 32 bytes base64url', () => {
    const token = newToken(new Uint8Array(32).fill(251));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashToken is SHA-256 hex, stable', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('sessionState', () => {
    const s = { createdAt: T0, lastActiveAt: T0 };
    const hour = limits.sessionTouchIntervalMs;
    const ttl = limits.sessionTtlMs;
    expect(sessionState(s, at(hour - 1), limits)).toEqual({ touch: false });
    expect(sessionState(s, at(hour), limits)).toEqual({ touch: true });
    expect(sessionState(s, at(ttl - 1), limits)).toEqual({ touch: true });
    expect(sessionState(s, at(ttl), limits)).toBe('expired');
  });

  it('sessionState: absolute cap of 90 days, even when used a minute ago', () => {
    const day = 86_400_000;
    const s = { createdAt: T0, lastActiveAt: new Date(T0.getTime() + 90 * day - 60_000) };
    expect(limits.sessionMaxAgeMs).toBe(90 * day);
    expect(sessionState(s, at(90 * day - 1), limits)).toEqual({ touch: false });
    expect(sessionState(s, at(90 * day), limits)).toBe('expired');
    const idle = { createdAt: T0, lastActiveAt: T0 };
    expect(sessionState(idle, at(30 * day), limits)).toBe('expired');
  });

  it('sessionCookieMaxAgeSeconds: idle TTL, shortened by the cap, at least 1', () => {
    const day = 86_400_000;
    expect(sessionCookieMaxAgeSeconds(T0, at(0), limits)).toBe(30 * 86_400);
    expect(sessionCookieMaxAgeSeconds(T0, at(85 * day), limits)).toBe(5 * 86_400);
    expect(sessionCookieMaxAgeSeconds(T0, at(90 * day - 400), limits)).toBe(1);
    expect(sessionCookieMaxAgeSeconds(T0, at(95 * day), limits)).toBe(1);
  });
});

describe('rate limiter', () => {
  const rule = { max: 2, windowMs: 1000 };

  it('reset removes one key and gives it its full budget again', () => {
    const rl = createRateLimiter(() => T0);
    rl.check('a', rule);
    rl.check('a', rule);
    rl.check('b', rule);
    rl.check('b', rule);
    expect(rl.peek('a', rule).allowed).toBe(false);
    rl.reset('a');
    expect(rl.check('a', rule).allowed).toBe(true);
    expect(rl.check('a', rule).allowed).toBe(true);
    expect(rl.peek('b', rule).allowed).toBe(false);
    expect(rl.size()).toBe(2);
  });

  it('resetPrefix removes only keys with that prefix', () => {
    const rl = createRateLimiter(() => T0);
    for (const key of ['ip:1', 'ip:2', 'pause:x', 'verifyfail:ip:1']) {
      rl.check(key, rule);
      rl.check(key, rule);
    }
    rl.resetPrefix('ip:');
    expect(rl.size()).toBe(2);
    expect(rl.peek('ip:1', rule).allowed).toBe(true);
    expect(rl.peek('pause:x', rule).allowed).toBe(false);
    expect(rl.peek('verifyfail:ip:1', rule).allowed).toBe(false);
  });

  it('slides and reports retryAfterMs until the oldest hit leaves', () => {
    let now = T0;
    const rl = createRateLimiter(() => now);
    expect(rl.check('k', rule)).toEqual({ allowed: true, retryAfterMs: 0 });
    now = at(300);
    expect(rl.check('k', rule).allowed).toBe(true);
    now = at(400);
    expect(rl.check('k', rule)).toEqual({ allowed: false, retryAfterMs: 600 });
    now = at(999);
    expect(rl.check('k', rule)).toEqual({ allowed: false, retryAfterMs: 1 });
    now = at(1000);
    expect(rl.check('k', rule).allowed).toBe(true);
  });

  it('refused checks do not extend the block', () => {
    let now = T0;
    const rl = createRateLimiter(() => now);
    rl.check('k', rule);
    rl.check('k', rule);
    for (const ms of [100, 500, 900]) {
      now = at(ms);
      expect(rl.check('k', rule).allowed).toBe(false);
    }
    now = at(1000);
    expect(rl.check('k', rule).allowed).toBe(true);
  });

  it('sweeps expired keys and keeps the live ones', () => {
    let now = T0;
    const rl = createRateLimiter(() => now, { sweepEvery: 10 });
    for (let i = 0; i < 100; i++) {
      rl.check(`old${i}`, rule);
    }
    expect(rl.size()).toBe(100);
    now = at(5000);
    rl.check('live', rule);
    for (let i = 0; i < 10; i++) {
      rl.peek('live', rule);
    }
    expect(rl.size()).toBe(1);
    expect(rl.check('live', rule).allowed).toBe(true);
    expect(rl.check('live', rule).allowed).toBe(false);
  });

  it('caps the number of keys and evicts the oldest last hit', () => {
    let now = T0;
    const rl = createRateLimiter(() => now);
    for (let i = 0; i < 50_000; i++) {
      now = at(i);
      rl.check(`k${i}`, { max: 1, windowMs: 10 * 60_000 });
    }
    expect(rl.size()).toBe(10_000);
    now = at(50_000);
    expect(rl.check('k49999', { max: 1, windowMs: 10 * 60_000 }).allowed).toBe(false);
    expect(rl.check('k0', { max: 1, windowMs: 10 * 60_000 }).allowed).toBe(true);
    expect(createRateLimiter(() => T0, { maxKeys: 3 }).size()).toBe(0);
  });

  it('honours a custom cap', () => {
    const rl = createRateLimiter(() => T0, { maxKeys: 3 });
    for (let i = 0; i < 10; i++) {
      rl.hit(`k${i}`, 1000);
    }
    expect(rl.size()).toBe(3);
  });

  it('peek records nothing, hit records', () => {
    const rl = createRateLimiter(() => T0);
    for (let i = 0; i < 5; i++) {
      expect(rl.peek('k', rule).allowed).toBe(true);
    }
    expect(rl.size()).toBe(0);
    rl.hit('k', 1000);
    expect(rl.peek('k', rule).allowed).toBe(true);
    rl.hit('k', 1000);
    expect(rl.peek('k', rule)).toEqual({ allowed: false, retryAfterMs: 1000 });
    expect(rl.check('k', rule).allowed).toBe(false);
  });

  it('keys are independent', () => {
    const rl = createRateLimiter(() => T0);
    rl.check('a', { max: 1, windowMs: 1000 });
    expect(rl.check('a', { max: 1, windowMs: 1000 }).allowed).toBe(false);
    expect(rl.check('b', { max: 1, windowMs: 1000 }).allowed).toBe(true);
  });
});

describe('hasRole', () => {
  const member = { isManager: false, isOwner: false };
  const manager = { isManager: true, isOwner: false };
  const owner = { isManager: false, isOwner: true };
  const all = [ROLE.HELPER, ROLE.MANAGER, ROLE.OWNER, ROLE.PLATFORM] as const;

  it.each([
    ['member', member, [true, false, false, false]],
    ['manager', manager, [true, true, false, false]],
    ['owner', owner, [true, true, true, false]],
  ])('%s', (_n, flags, expected) => {
    expect(all.map(r => hasRole(flags, r))).toEqual(expected);
  });
});

describe('errors', () => {
  it('carry codes', () => {
    expect(new TooManyRequestsError(5).retryAfterMs).toBe(5);
    expect(new TooManyRequestsError(5).code).toBe('too_many_requests');
    expect(new UnauthenticatedError().code).toBe('unauthenticated');
    expect(new ForbiddenError().code).toBe('forbidden');
    expect(new InvalidCodeError().code).toBe('invalid_code');
  });
});

describe('IDENTITY_LIMITS', () => {
  it('equals the decided values', () => {
    expect(IDENTITY_LIMITS).toEqual({
      codeTtlMs: 300_000,
      maxAttempts: 5,
      requestsPerAddressPerHour: 12,
      minPauseMs: 60_000,
      freshCodeWindowMs: 120_000,
      mailsPerAddressPerHour: 3,
      verifyFailuresPerIpPerHour: 100,
      requestsPerIpPerHour: 600,
      minResponseMs: 300,
      sessionTtlMs: 30 * 86_400_000,
      sessionMaxAgeMs: 90 * 86_400_000,
      sessionTouchIntervalMs: 3_600_000,
      codeRetentionMs: 86_400_000,
    });
  });
});
