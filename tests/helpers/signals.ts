import { ABUSE_SIGNAL, type AbuseSignal, type AbuseSignals } from '#modules/identity';

export interface RecordedSignal { signal: AbuseSignal, source: string | null | undefined }

export interface RecordingSignals extends AbuseSignals {
  calls: RecordedSignal[]
  /** Recorded signals, without sources. */
  signals: () => AbuseSignal[]
}

/** Fake `IdentityDeps.signals` that remembers every `record` call; also the no-op default of the test setups. */
export function createRecordingSignals(): RecordingSignals {
  const calls: RecordedSignal[] = [];
  return {
    calls,
    signals: () => calls.map(c => c.signal),
    record(signal, source) {
      calls.push({ signal, source });
    },
    summary: () => ({
      counts: Object.fromEntries(Object.values(ABUSE_SIGNAL).map(s => [s, calls.filter(c => c.signal === s).length])) as Record<AbuseSignal, number>,
      distinctSources: 0,
      topSourceFailures: 0,
    }),
    size: () => ({ events: calls.length, sources: 0 }),
  };
}
