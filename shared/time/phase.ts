import type { ObjectValues } from '#shared/types';
import type { TimeRange } from './range';

export const PHASE = { SETUP: 'setup', EVENT: 'event', TEARDOWN: 'teardown' } as const;
export type Phase = ObjectValues<typeof PHASE>;

export function derivePhase(shift: TimeRange, event: TimeRange): Phase {
  if (shift.startsAt < event.startsAt) {
    return PHASE.SETUP;
  }
  if (shift.endsAt > event.endsAt) {
    return PHASE.TEARDOWN;
  }
  return PHASE.EVENT;
}
