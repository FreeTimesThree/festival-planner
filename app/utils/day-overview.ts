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

/** Quarter-hour rows of a day (00:00 to 24:00). */
export const DAY_ROWS = 96
/** Rows of the grid: the quarter hours plus one "after midnight" row (collapsed unless a shift ends after midnight). */
export const GRID_ROWS = DAY_ROWS + 1

export interface ShiftRows {
  /** 0-based quarter-hour row of the start (rounded down) */
  rowStart: number
  /** exclusive end row (rounded up, 1..97); at least one row after `rowStart`; 97 = into the "after midnight" row */
  rowEnd: number
  /** the real end lies after midnight of the start day (the shift reaches into the extra row) */
  endsAfterMidnight: boolean
}

/** Grid rows of a shift in the event zone: start down, end up to the 15-minute row, at least one row; an end after midnight reaches into the extra row 97, an end at 24:00 stops at row 96. */
export function shiftRows(slot: { startsAt: Date, endsAt: Date }, zone: string): ShiftRows {
  const start = instantToLocal(slot.startsAt, zone)
  const end = instantToLocal(slot.endsAt, zone)
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  const rowStart = Math.min(DAY_ROWS - 1, Math.floor(minutes(start.time) / 15))
  const nextDay = end.date > start.date
  const midnight = nextDay && end.time === '00:00'
  const rowEnd = midnight ? DAY_ROWS : nextDay ? GRID_ROWS : Math.min(DAY_ROWS, Math.ceil(minutes(end.time) / 15))
  const endsAfterMidnight = nextDay && !midnight
  return { rowStart, rowEnd: Math.max(rowEnd, rowStart + 1), endsAfterMidnight }
}

export interface ShiftPlacement<T> extends ShiftRows {
  slot: T
  /** 0-based lane (column inside the day) */
  lane: number
  /** number of lanes the shift covers: it expands over free lanes to its right */
  laneSpan: number
}

/** Rows and lanes of one day's shifts (overlaps side by side); the result keeps the input order. */
export function layoutDay<T extends { startsAt: Date, endsAt: Date }>(slots: readonly T[], zone: string): { lanes: number, items: ShiftPlacement<T>[] } {
  const items: ShiftPlacement<T>[] = slots.map(slot => ({ slot, ...shiftRows(slot, zone), lane: 0, laneSpan: 1 }))
  const laneEnds: number[] = []
  for (const item of [...items].sort((a, b) => a.rowStart - b.rowStart || a.rowEnd - b.rowEnd)) {
    let lane = laneEnds.findIndex(end => end <= item.rowStart)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = item.rowEnd
    item.lane = lane
  }
  const lanes = Math.max(1, laneEnds.length)
  for (const item of items) {
    let next = item.lane + 1
    const blocked = (lane: number) => items.some(o => o.lane === lane && o.rowStart < item.rowEnd && item.rowStart < o.rowEnd)
    while (next < lanes && !blocked(next)) next++
    item.laneSpan = next - item.lane
  }
  return { lanes, items }
}
