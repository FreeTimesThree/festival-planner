import type { ObjectValues } from '#shared/types'
import type { TimeRange } from './range'

export const PHASE = { SETUP: 'setup', EVENT: 'event', TEARDOWN: 'teardown' } as const
export type Phase = ObjectValues<typeof PHASE>

export function derivePhase(slot: TimeRange, event: TimeRange): Phase {
  if (slot.startsAt < event.startsAt) return PHASE.SETUP
  if (slot.endsAt > event.endsAt) return PHASE.TEARDOWN
  return PHASE.EVENT
}
