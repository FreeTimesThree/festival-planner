import type { ObjectValues } from '#shared/types';

/** Events that point to attempts to lock people out or to a hidden outage. Counted in memory only. */
export const ABUSE_SIGNAL = {
  CODE_LOCKED: 'code_locked',
  CODE_EXPIRED: 'code_expired',
  VERIFY_IP_LIMITED: 'verify_ip_limited',
  REQUEST_LIMITED: 'request_limited',
  MAIL_CAP_REACHED: 'mail_cap_reached',
  REQUEST_ERROR: 'request_error',
} as const;
export type AbuseSignal = ObjectValues<typeof ABUSE_SIGNAL>;

export interface AbuseThreshold {
  /** Events within `windowMs` that trigger one immediate warning. */
  count: number
  windowMs: number
}
export type AbuseThresholds = Record<AbuseSignal, AbuseThreshold>;

export interface AbuseSignalsSummary {
  counts: Record<AbuseSignal, number>
  distinctSources: number
  topSourceFailures: number
}

export interface AbuseSignalsOptions {
  now: () => Date
  /** Receives fixed lines made of counters only. */
  log: (line: string) => void
  thresholds: AbuseThresholds
  /** Window of `summary()` (default one hour). The immediate warnings use each threshold's own window. */
  windowMs?: number
}

export type AbuseSignals = ReturnType<typeof createAbuseSignals>;

export const MAX_SOURCE_KEYS = 10_000;
/** Timestamps kept per signal and per source; counts saturate here, which keeps memory bounded. */
const MAX_EVENTS_PER_SIGNAL = 10_000;
const MAX_EVENTS_PER_SOURCE = 100;
const SUMMARY_WINDOW_MS = 60 * 60_000;

const SIGNALS = Object.values(ABUSE_SIGNAL);

/** Index of the first timestamp inside the window (timestamps are ascending): binary search. */
function firstInWindow(times: readonly number[], t: number, windowMs: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t - times[mid]! < windowMs) {
      hi = mid;
    }
    else {
      lo = mid + 1;
    }
  }
  return lo;
}

const countIn = (times: readonly number[], t: number, windowMs: number): number => times.length - firstInWindow(times, t, windowMs);

/** Drops timestamps that left the window, in place. */
function prune(times: number[], t: number, windowMs: number): number[] {
  const i = firstInWindow(times, t, windowMs);
  if (i > 0) {
    times.splice(0, i);
  }
  return times;
}

/** Fixed text: counters only, never an address, an IP or an error message. */
export function formatSignalWarning(signal: AbuseSignal, count: number, distinctSources: number, topSourceFailures: number, windowMs: number): string {
  return `login abuse signal: ${signal}=${count} distinct_sources=${distinctSources} top_source_failures=${topSourceFailures} window=${Math.round(windowMs / 60_000)}min`;
}

export function formatSignalsSummary(summary: AbuseSignalsSummary): string {
  const counts = SIGNALS.map(s => `${s}=${summary.counts[s]}`).join(' ');
  return `login signals last hour: ${counts} distinct_sources=${summary.distinctSources} top_source_failures=${summary.topSourceFailures}`;
}

/**
 * Sliding-window counters per signal plus a bounded failure distribution per opaque source key.
 * The source keys (output of `ipLimiterKey`) live only in this object's memory: they are never
 * logged, hashed or stored, and no log line carries anything but counters.
 * Two windows are kept apart: each signal's own window decides the immediate warning,
 * `summaryWindowMs` (one hour) decides `summary()`.
 */
export function createAbuseSignals({ now, log, thresholds, windowMs: summaryWindowMs = SUMMARY_WINDOW_MS }: AbuseSignalsOptions) {
  const keepMs = Math.max(summaryWindowMs, ...SIGNALS.map(s => thresholds[s].windowMs));
  const events = new Map<AbuseSignal, number[]>(SIGNALS.map(s => [s, []]));
  const lastWarned = new Map<AbuseSignal, number>();
  // Map order is the order of last use (a touch re-inserts the key), so the first key is the least recently used.
  const sources = new Map<string, number[]>();

  function touchSource(key: string, t: number): void {
    const times = prune(sources.get(key) ?? [], t, keepMs);
    times.push(t);
    if (times.length > MAX_EVENTS_PER_SOURCE) {
      times.shift();
    }
    sources.delete(key);
    if (sources.size >= MAX_SOURCE_KEYS) {
      const oldest = sources.keys().next();
      if (!oldest.done) {
        sources.delete(oldest.value);
      }
    }
    sources.set(key, times);
  }

  function distribution(t: number, windowMs: number): { distinct: number, top: number } {
    let distinct = 0;
    let top = 0;
    for (const times of sources.values()) {
      const n = countIn(times, t, windowMs);
      if (n === 0) {
        continue;
      }
      distinct++;
      top = Math.max(top, n);
    }
    return { distinct, top };
  }

  return {
    record(signal: AbuseSignal, source?: string | null): void {
      const t = now().getTime();
      const times = prune(events.get(signal)!, t, keepMs);
      times.push(t);
      if (times.length > MAX_EVENTS_PER_SIGNAL) {
        times.shift();
      }
      if (source != null) {
        touchSource(source, t);
      }

      const { count, windowMs } = thresholds[signal];
      const inWindow = countIn(times, t, windowMs);
      const warned = lastWarned.get(signal);
      if (inWindow < count || (warned !== undefined && t - warned < windowMs)) {
        return;
      }
      lastWarned.set(signal, t);
      const { distinct, top } = distribution(t, windowMs);
      log(formatSignalWarning(signal, inWindow, distinct, top, windowMs));
    },

    /** Counts of the last `windowMs` (one hour) and the source distribution over the same window. */
    summary(): AbuseSignalsSummary {
      const t = now().getTime();
      const counts = Object.fromEntries(SIGNALS.map(s => [s, countIn(events.get(s)!, t, summaryWindowMs)])) as Record<AbuseSignal, number>;
      const { distinct, top } = distribution(t, summaryWindowMs);
      return { counts, distinctSources: distinct, topSourceFailures: top };
    },

    /** Sizes for tests and metrics: stored timestamps and tracked source keys. */
    size(): { events: number, sources: number } {
      let total = 0;
      for (const times of events.values()) {
        total += times.length;
      }
      return { events: total, sources: sources.size };
    },
  };
}
