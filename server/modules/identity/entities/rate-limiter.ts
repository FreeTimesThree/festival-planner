export interface RateLimit {
  max: number
  windowMs: number
}

export interface RateCheck {
  allowed: boolean
  retryAfterMs: number
}

export interface RateLimiterOptions {
  /** Upper bound of tracked keys (default 10,000). */
  maxKeys?: number
  /** Expired keys are swept every this many calls (default 1,000). */
  sweepEvery?: number
}

export const DEFAULT_MAX_KEYS = 10_000;
const DEFAULT_SWEEP_EVERY = 1000;

/**
 * In-memory sliding window. A refused check records nothing; an allowed one records a hit.
 * The window of each key is remembered so expired keys can be swept; the number of keys is capped.
 * Trade-off at the cap: the key with the oldest last hit is evicted, which resets its budget. An
 * attacker flooding with distinct keys can thereby reset others, but memory stays bounded; that
 * beats growing without limit, and the per-address and per-IP keys together make it costly.
 */
export function createRateLimiter(now: () => Date, options: RateLimiterOptions = {}) {
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const sweepEvery = options.sweepEvery ?? DEFAULT_SWEEP_EVERY;
  const entries = new Map<string, { hits: number[], windowMs: number }>();
  let calls = 0;

  function sweep(t: number): void {
    for (const [key, entry] of entries) {
      const last = entry.hits.at(-1);
      if (last === undefined || t - last >= entry.windowMs) {
        entries.delete(key);
      }
    }
  }

  // Map order is the order of the last recorded hit (a hit re-inserts its key), so the first key is the oldest.
  function evictOldest(): void {
    const oldest = entries.keys().next();
    if (!oldest.done) {
      entries.delete(oldest.value);
    }
  }

  function recent(key: string, windowMs: number, t: number): number[] {
    return (entries.get(key)?.hits ?? []).filter(hit => t - hit < windowMs);
  }

  function record(key: string, hits: number[], windowMs: number, newHit: boolean): void {
    if (newHit) {
      entries.delete(key);
    }
    if (!entries.has(key) && entries.size >= maxKeys) {
      evictOldest();
    }
    entries.set(key, { hits, windowMs });
  }

  function tick(t: number): void {
    if (++calls % sweepEvery === 0) {
      sweep(t);
    }
  }

  function evaluate(key: string, { max, windowMs }: RateLimit, t: number) {
    const hits = recent(key, windowMs, t);
    if (hits.length >= max) {
      return { hits, result: { allowed: false, retryAfterMs: hits[0]! + windowMs - t } };
    }
    return { hits, result: { allowed: true, retryAfterMs: 0 } };
  }

  return {
    check(key: string, limit: RateLimit): RateCheck {
      const t = now().getTime();
      tick(t);
      const { hits, result } = evaluate(key, limit, t);
      if (!result.allowed) {
        record(key, hits, limit.windowMs, false);
        return result;
      }
      hits.push(t);
      record(key, hits, limit.windowMs, true);
      return result;
    },
    /** Like `check`, but records nothing. */
    peek(key: string, limit: RateLimit): RateCheck {
      const t = now().getTime();
      tick(t);
      return evaluate(key, limit, t).result;
    },
    /** Records a hit without checking. */
    hit(key: string, windowMs: number): void {
      const t = now().getTime();
      tick(t);
      const hits = recent(key, windowMs, t);
      hits.push(t);
      record(key, hits, windowMs, true);
    },
    /** Forgets one key: it has its full budget again. */
    reset(key: string): void {
      entries.delete(key);
    },
    /** Forgets every key that starts with the prefix (for example `ip:`). */
    resetPrefix(prefix: string): void {
      for (const key of [...entries.keys()]) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
        }
      }
    },
    /** Number of tracked keys (for tests and metrics). */
    size(): number {
      return entries.size;
    },
  };
}
