import { describe, expect, it } from 'vitest';
import { ABUSE_SIGNAL, createAbuseSignals, formatSignalsSummary, MAX_SOURCE_KEYS, type AbuseSignal, type AbuseThresholds } from '#modules/identity/entities';
import { ABUSE_THRESHOLDS } from '#modules/identity/config';

const T0 = Date.parse('2026-06-01T12:00:00Z');
const MIN = 60_000;
const SIGNALS = Object.values(ABUSE_SIGNAL);

function setup(thresholds: AbuseThresholds = ABUSE_THRESHOLDS) {
  let now = T0;
  const lines: string[] = [];
  const signals = createAbuseSignals({ now: () => new Date(now), log: l => lines.push(l), thresholds });
  return { signals, lines, advance: (ms: number) => void (now += ms) };
}

const repeat = (n: number, fn: (i: number) => void) => Array.from({ length: n }, (_, i) => fn(i));

describe('createAbuseSignals: warnings', () => {
  it('logs nothing below the threshold, exactly one warning at it, nothing more in the window', () => {
    const { signals, lines } = setup();
    repeat(2, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED));
    expect(lines).toEqual([]);
    signals.record(ABUSE_SIGNAL.CODE_LOCKED);
    expect(lines).toEqual(['login abuse signal: code_locked=3 distinct_sources=0 top_source_failures=0 window=10min']);
    repeat(20, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED));
    expect(lines).toHaveLength(1);
  });

  it('warns again after the window has passed', () => {
    const { signals, lines, advance } = setup();
    repeat(3, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED));
    advance(10 * MIN);
    repeat(2, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED));
    expect(lines).toHaveLength(1);
    signals.record(ABUSE_SIGNAL.CODE_LOCKED);
    expect(lines).toHaveLength(2);
  });

  it('drops old events out of the counts', () => {
    const { signals, lines, advance } = setup();
    repeat(2, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED));
    advance(10 * MIN);
    signals.record(ABUSE_SIGNAL.CODE_LOCKED);
    expect(lines).toEqual([]);
    expect(signals.summary().counts.code_locked).toBe(3);
  });

  it('counts each signal on its own', () => {
    const { signals, lines } = setup();
    repeat(2, () => SIGNALS.forEach(s => signals.record(s)));
    expect(lines).toEqual([]);
  });

  it('summary counts the last hour only', () => {
    const { signals, advance } = setup();
    signals.record(ABUSE_SIGNAL.CODE_EXPIRED);
    advance(59 * MIN);
    signals.record(ABUSE_SIGNAL.CODE_EXPIRED);
    expect(signals.summary().counts.code_expired).toBe(2);
    advance(2 * MIN);
    expect(signals.summary().counts.code_expired).toBe(1);
    advance(60 * MIN);
    expect(signals.summary().counts).toEqual(Object.fromEntries(SIGNALS.map(s => [s, 0])));
  });

  it('keeps memory bounded under 100,000 events', () => {
    const { signals } = setup();
    repeat(100_000, i => signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, `k${i % 3}`));
    expect(signals.size().events).toBeLessThanOrEqual(10_000);
    expect(signals.size().sources).toBe(3);
  });

  it('logs fixed text per signal: no @, only counters as digits', () => {
    for (const signal of SIGNALS) {
      const { signals, lines } = setup({ ...ABUSE_THRESHOLDS, [signal]: { count: 2, windowMs: 10 * MIN } });
      signals.record(signal, '203.0.113.7');
      signals.record(signal, '203.0.113.7');
      expect(lines).toEqual([`login abuse signal: ${signal}=2 distinct_sources=1 top_source_failures=2 window=10min`]);
      expect(lines[0]).not.toContain('@');
      expect(lines[0]!.replace(/(distinct_sources|top_source_failures|window)=\d+|=\d+/g, '')).not.toMatch(/\d/);
    }
  });

  it('formats the summary as one fixed line', () => {
    const { signals } = setup();
    signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'a');
    expect(formatSignalsSummary(signals.summary())).toBe(
      'login signals last hour: code_locked=1 code_expired=0 verify_ip_limited=0 request_limited=0 mail_cap_reached=0 request_error=0 distinct_sources=1 top_source_failures=1',
    );
  });
});

describe('createAbuseSignals: source distribution', () => {
  it('shows distinct sources and the busiest one', () => {
    const { signals } = setup();
    repeat(5, () => signals.record(ABUSE_SIGNAL.CODE_EXPIRED, 'a'));
    repeat(2, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'b'));
    signals.record(ABUSE_SIGNAL.REQUEST_ERROR, 'c');
    expect(signals.summary()).toMatchObject({ distinctSources: 3, topSourceFailures: 5 });
  });

  it('counts the same key twice as one source, and ignores missing sources', () => {
    const { signals } = setup();
    signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'a');
    signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'a');
    signals.record(ABUSE_SIGNAL.CODE_LOCKED, null);
    signals.record(ABUSE_SIGNAL.CODE_LOCKED);
    expect(signals.summary()).toMatchObject({ distinctSources: 1, topSourceFailures: 2 });
  });

  it('drops the numbers after the window has passed', () => {
    const { signals, advance } = setup();
    repeat(4, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'a'));
    advance(61 * MIN);
    expect(signals.summary()).toMatchObject({ distinctSources: 0, topSourceFailures: 0 });
  });

  it('warning lines use the signal window for the distribution', () => {
    const { signals, lines, advance } = setup();
    repeat(5, () => signals.record(ABUSE_SIGNAL.REQUEST_ERROR, 'old'));
    advance(20 * MIN);
    repeat(3, () => signals.record(ABUSE_SIGNAL.CODE_LOCKED, 'new'));
    expect(lines.at(-1)).toBe('login abuse signal: code_locked=3 distinct_sources=1 top_source_failures=3 window=10min');
  });

  it('never holds more than 10,000 keys, evicting the least recently used', () => {
    const { signals } = setup();
    repeat(50_000, i => signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, `src${i}`));
    expect(signals.size().sources).toBe(MAX_SOURCE_KEYS);
    expect(signals.summary().distinctSources).toBe(MAX_SOURCE_KEYS);
  });

  it('keeps a recently used key when the map is full', () => {
    const { signals } = setup();
    signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, 'keep');
    repeat(MAX_SOURCE_KEYS - 1, i => signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, `src${i}`));
    signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, 'keep');
    signals.record(ABUSE_SIGNAL.REQUEST_LIMITED, 'newcomer');
    expect(signals.summary().topSourceFailures).toBe(2);
  });

  it('never logs a source key in any form', () => {
    const lines: string[] = [];
    let now = T0;
    const thresholds = Object.fromEntries(SIGNALS.map(s => [s, { count: 1, windowMs: MIN }])) as Record<AbuseSignal, { count: number, windowMs: number }>;
    const signals = createAbuseSignals({ now: () => new Date(now), log: l => lines.push(l), thresholds });
    for (const s of SIGNALS) {
      signals.record(s, '203.0.113.7');
      signals.record(s, '2001:db8:1:2::');
    }
    lines.push(formatSignalsSummary(signals.summary()));
    now += 1;
    const text = lines.join('\n');
    expect(lines.length).toBeGreaterThan(SIGNALS.length);
    for (const needle of ['203', '113', '2001', 'db8', '::', '.7']) {
      expect(text).not.toContain(needle);
    }
  });
});
