import type { Locale } from '#shared/domain'
import { formatDate, instantToLocal, localToInstant, PHASE, type Phase } from '#shared/time'
import type { EventDto, SlotDto } from '~/composables/api-types'
import { groupSlotsByDay, type SlotDay } from './group-slots-by-day'
import { slotLocalTimes } from './slot-form'

export type ShiftItem = Omit<SlotDto, 'startsAt' | 'endsAt'> & { startsAt: Date, endsAt: Date, source: SlotDto }

/** Days of the day overview from the API data (strings become dates; the original stays in `source`). */
export function buildDays(event: Pick<EventDto, 'startsAt' | 'endsAt' | 'timezone'>, slots: readonly SlotDto[]): SlotDay<ShiftItem>[] {
  const items = slots.map(s => ({ ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt), source: s }))
  return groupSlotsByDay(items, { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) }, event.timezone)
}

/** Mobile start day: today if it is one of the days, else the first day. */
export function defaultDayIndex(days: readonly { date: string }[], now: Date, zone: string): number {
  const index = days.findIndex(d => d.date === instantToLocal(now, zone).date)
  return index === -1 ? 0 : index
}

/** Label of a shift (its own phase) or of a whole day (its phase): only setup and teardown have one. */
export function phaseLabelKey(phase: Phase | undefined): 'setup' | 'teardown' | null {
  if (phase === PHASE.SETUP) return 'setup'
  if (phase === PHASE.TEARDOWN) return 'teardown'
  return null
}

/** `9:00-13:00`, 24 h, in the event zone; an end at midnight reads 24:00. */
export function shiftTimes(slot: Pick<SlotDto, 'startsAt' | 'endsAt'>, zone: string): string {
  const { startTime, endTime } = slotLocalTimes(slot, zone)
  return `${startTime}–${endTime}`
}

/** Heading of a day column, e.g. `12.07.2026`. */
export function dayHeading(date: string, zone: string, locale: Locale): string {
  return formatDate(localToInstant(date, '12:00', zone), zone, locale)
}

/** Index of the day that fills the track at this scroll position (one day per track width). */
export function indexFromScroll(scrollLeft: number, trackWidth: number, count: number): number {
  if (trackWidth <= 0 || count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / trackWidth)))
}
