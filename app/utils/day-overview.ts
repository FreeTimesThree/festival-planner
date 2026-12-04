import type { Locale } from '#shared/domain';
import { formatDate, instantToLocal, localToInstant, PHASE, type Phase } from '#shared/time';
import type { EventDto, ShiftDto, StationDto } from '~/composables/api-types';
import { groupShiftsByDay, type ShiftDay } from './group-shifts-by-day';
import { shiftLocalTimes } from './shift-form';

export type ShiftItem = Omit<ShiftDto, 'startsAt' | 'endsAt'> & { startsAt: Date, endsAt: Date, source: ShiftDto };

/** A shift of the API with real dates (the original stays in `source`). */
export function toShiftItem(shift: ShiftDto): ShiftItem {
  return { ...shift, startsAt: new Date(shift.startsAt), endsAt: new Date(shift.endsAt), source: shift };
}

/** Days of the day overview from the API data (strings become dates; the original stays in `source`). */
export function buildDays(event: Pick<EventDto, 'startsAt' | 'endsAt' | 'timezone'>, shifts: readonly ShiftDto[]): ShiftDay<ShiftItem>[] {
  return groupShiftsByDay(shifts.map(toShiftItem), { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) }, event.timezone);
}

/** Mobile start day: today if it is one of the days, else the first day. */
export function defaultDayIndex(days: readonly { date: string }[], now: Date, zone: string): number {
  const index = days.findIndex(d => d.date === instantToLocal(now, zone).date);
  return index === -1 ? 0 : index;
}

/** Label of a shift (its own phase) or of a whole day (its phase): only setup and teardown have one. */
export function phaseLabelKey(phase: Phase | undefined): 'setup' | 'teardown' | null {
  if (phase === PHASE.SETUP) {
    return 'setup';
  }
  if (phase === PHASE.TEARDOWN) {
    return 'teardown';
  }
  return null;
}

/** `9:00-13:00`, 24 h, in the event zone; an end at midnight reads 24:00. */
export function shiftTimes(shift: Pick<ShiftDto, 'startsAt' | 'endsAt'>, zone: string): string {
  const { startTime, endTime } = shiftLocalTimes(shift, zone);
  return `${startTime}–${endTime}`;
}

/** True when the shift ends on another day than it starts (the card shows a date hint); an end at 24:00 counts as the start day. */
export function shiftEndsOnOtherDay(shift: Pick<ShiftDto, 'startsAt' | 'endsAt'>, zone: string): boolean {
  const { date, endDate } = shiftLocalTimes(shift, zone);
  return endDate !== date;
}

/** Shifts whose start date in the zone is the day (a shift across midnight stays on its start day). */
export function shiftsOfDay<T extends { startsAt: Date | string }>(shifts: readonly T[], day: string, zone: string): T[] {
  return shifts.filter(s => instantToLocal(new Date(s.startsAt), zone).date === day);
}

/** `13.07.` of the end day for a shift that ends on another day than it starts, else null (date hint on the card). */
export function shiftEndDateHint(shift: Pick<ShiftDto, 'startsAt' | 'endsAt'>, zone: string): string | null {
  const { date, endDate } = shiftLocalTimes(shift, zone);
  if (endDate === date) {
    return null;
  }
  return `${endDate.slice(8, 10)}.${endDate.slice(5, 7)}.`;
}

/** Width of the fill bar in percent, capped at 100. */
export function fillPercent(count: number, capacity: number): number {
  if (capacity <= 0) {
    return 100;
  }
  return Math.min(100, Math.max(0, Math.round(count / capacity * 100)));
}

export type FillLevel = 'free' | 'almost' | 'full';

/** `2/3` plus a level: free below 75 %, almost from 75 % to below 100 %, full from 100 % (more than the capacity too). The label is the information, colour only extra. */
export function fillStatus(count: number, capacity: number): { label: string, level: FillLevel } {
  const label = `${count}/${capacity}`;
  if (capacity <= 0 || count >= capacity) {
    return { label, level: 'full' };
  }
  return { label, level: count * 4 >= capacity * 3 ? 'almost' : 'free' };
}

/** Heading of a day column, e.g. `12.07.2026`. */
export function dayHeading(date: string, zone: string, locale: Locale): string {
  const instant = localToInstant(date, '12:00', zone);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: zone }).format(instant);
  return `${weekday}, ${formatDate(instant, zone, locale)}`;
}

/** Index of the column (day or station) that fills the track at this scroll position (one per track width). */
export function indexFromScroll(scrollLeft: number, trackWidth: number, count: number): number {
  if (trackWidth <= 0 || count <= 0) {
    return 0;
  }
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / trackWidth)));
}

export interface StationNav { visible: boolean, canPrevious: boolean, canNext: boolean }

/** Previous/next station buttons: shown only when the columns do not all fit; disabled at the scroll ends. */
export function stationNav(scrollLeft: number, clientWidth: number, scrollWidth: number, count: number): StationNav {
  const visible = count > 1 && scrollWidth > clientWidth + 1;
  return { visible, canPrevious: visible && scrollLeft > 1, canNext: visible && scrollLeft + clientWidth < scrollWidth - 1 };
}

/** Scroll position of the neighbouring station column (one column = scrollWidth / count), clamped to the scrollable range. */
export function stationScrollTarget(direction: -1 | 1, scrollLeft: number, clientWidth: number, scrollWidth: number, count: number): number {
  if (count <= 0) {
    return 0;
  }
  const column = scrollWidth / count;
  const current = indexFromScroll(scrollLeft, column, count);
  return Math.min(Math.max(0, scrollWidth - clientWidth), Math.max(0, (current + direction) * column));
}

/** Quarter-hour rows of a day (00:00 to 24:00). */
export const DAY_ROWS = 96;
/** Rows of the grid: the quarter hours plus one "after midnight" row (collapsed unless a shift ends after midnight). */
export const GRID_ROWS = DAY_ROWS + 1;

export interface ShiftRows {
  /** 0-based quarter-hour row of the start (rounded down) */
  rowStart: number
  /** exclusive end row (rounded up, 1..97); at least one row after `rowStart`; 97 = into the "after midnight" row */
  rowEnd: number
  /** the real end lies after midnight of the start day (the shift reaches into the extra row) */
  endsAfterMidnight: boolean
}

/** Grid rows of a shift in the event zone: start down, end up to the 15-minute row, at least one row; an end after midnight reaches into the extra row 97, an end at 24:00 stops at row 96. */
export function shiftRows(shift: { startsAt: Date, endsAt: Date }, zone: string): ShiftRows {
  const start = instantToLocal(shift.startsAt, zone);
  const end = instantToLocal(shift.endsAt, zone);
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const rowStart = Math.min(DAY_ROWS - 1, Math.floor(minutes(start.time) / 15));
  const nextDay = end.date > start.date;
  const midnight = nextDay && end.time === '00:00';
  const rowEnd = midnight ? DAY_ROWS : nextDay ? GRID_ROWS : Math.min(DAY_ROWS, Math.ceil(minutes(end.time) / 15));
  const endsAfterMidnight = nextDay && !midnight;
  return { rowStart, rowEnd: Math.max(rowEnd, rowStart + 1), endsAfterMidnight };
}

export interface ShiftPlacement<T> extends ShiftRows {
  shift: T
  /** 0-based lane (column inside the station column) */
  lane: number
  /** number of lanes the shift covers: it expands over free lanes to its right */
  laneSpan: number
}

/** Rows and lanes of the shifts of one station and day (overlaps side by side); the result keeps the input order. */
export function layoutDay<T extends { startsAt: Date, endsAt: Date }>(shifts: readonly T[], zone: string): { lanes: number, items: ShiftPlacement<T>[] } {
  const items: ShiftPlacement<T>[] = shifts.map(shift => ({ shift, ...shiftRows(shift, zone), lane: 0, laneSpan: 1 }));
  const laneEnds: number[] = [];
  for (const item of [...items].sort((a, b) => a.rowStart - b.rowStart || a.rowEnd - b.rowEnd)) {
    let lane = laneEnds.findIndex(end => end <= item.rowStart);
    if (lane === -1) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = item.rowEnd;
    item.lane = lane;
  }
  const lanes = Math.max(1, laneEnds.length);
  for (const item of items) {
    let next = item.lane + 1;
    const blocked = (lane: number) => items.some(o => o.lane === lane && o.rowStart < item.rowEnd && item.rowStart < o.rowEnd);
    while (next < lanes && !blocked(next)) {
      next++;
    }
    item.laneSpan = next - item.lane;
  }
  return { lanes, items };
}

export interface StationColumn<T> {
  station: StationDto
  /** number of lanes of this station that day (at least 1) */
  lanes: number
  items: ShiftPlacement<T>[]
}

export interface StationColumns<T> {
  columns: StationColumn<T>[]
  rows: {
    /** rows of the shared grid: 96, or 97 when `afterMidnightUsed` */
    total: number
    /** a shift of the day reaches the extra row 97 */
    afterMidnightUsed: boolean
  }
}

/**
 * Columns of one day: only stations with a shift that day, in name order (case-insensitive, id as tie-break), each with its own
 * lanes. All columns use the same row grid (rows from the wall-clock time), so equal times align. Shifts of unknown stations are ignored.
 */
export function layoutStationColumns<T extends { stationId: string, startsAt: Date, endsAt: Date }>(shifts: readonly T[], stations: readonly StationDto[], zone: string): StationColumns<T> {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const sorted = [...stations].sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const columns: StationColumn<T>[] = [];
  for (const station of sorted) {
    const own = shifts.filter(s => s.stationId === station.id);
    if (own.length === 0) {
      continue;
    }
    columns.push({ station, ...layoutDay(own, zone) });
  }
  const afterMidnightUsed = columns.some(c => c.items.some(i => i.rowEnd === GRID_ROWS));
  return { columns, rows: { total: afterMidnightUsed ? GRID_ROWS : DAY_ROWS, afterMidnightUsed } };
}

/**
 * Proposed start time (HH:MM) of a new shift at a station on a day: the latest end of the station's shifts that start
 * on that day, but only when that end lies on the same day (not after midnight, not 24:00); otherwise null.
 */
export function proposedStartTime(shifts: readonly { stationId: string, startsAt: Date | string, endsAt: Date | string }[], stationId: string, day: string, zone: string): string | null {
  const own = shiftsOfDay(shifts.filter(s => s.stationId === stationId), day, zone);
  if (own.length === 0) {
    return null;
  }
  const latest = own.reduce((a, b) => (new Date(b.endsAt).getTime() > new Date(a.endsAt).getTime() ? b : a));
  const { date, endDate, endTime } = shiftLocalTimes({ startsAt: new Date(latest.startsAt).toISOString(), endsAt: new Date(latest.endsAt).toISOString() }, zone);
  return endDate === date && endTime !== '24:00' ? endTime : null;
}

export interface DayStripEntry {
  /** 1-based position in the list of all days. */
  number: number
  date: string
  phase: 'setup' | 'teardown' | null
}

/** Entries of the day strip: all days in order, with their 1-based number and the setup/teardown marker. */
export function dayStrip(days: readonly { date: string, phase?: Phase }[]): DayStripEntry[] {
  return days.map((d, i) => ({ number: i + 1, date: d.date, phase: phaseLabelKey(d.phase) }));
}
