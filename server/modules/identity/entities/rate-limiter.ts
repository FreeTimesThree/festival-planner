export interface RateLimit {
  max: number
  windowMs: number
}

export interface RateCheck {
  allowed: boolean
  retryAfterMs: number
}

/** In-memory sliding window. A refused check records nothing; an allowed one records a hit. */
export function createRateLimiter(now: () => Date) {
  const hits = new Map<string, number[]>()

  return {
    check(key: string, { max, windowMs }: RateLimit): RateCheck {
      const t = now().getTime()
      const recent = (hits.get(key) ?? []).filter(hit => t - hit < windowMs)
      if (recent.length >= max) {
        hits.set(key, recent)
        return { allowed: false, retryAfterMs: recent[0]! + windowMs - t }
      }
      recent.push(t)
      hits.set(key, recent)
      return { allowed: true, retryAfterMs: 0 }
    },
  }
}
