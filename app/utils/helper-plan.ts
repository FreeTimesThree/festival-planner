import { EVENT_STATUS, type EventStatus } from '#shared/domain';
import { instantToLocal, rangesOverlap } from '#shared/time';
import type { ShiftDto, StationDto } from '~/composables/api-types';
import { shiftsOfDay } from './day-overview';

export type ShiftAction = 'signUp' | 'signOut' | 'switch' | 'blocked' | 'full' | 'none';

export interface ShiftCardContext {
  /** Ids of the shifts the helper is signed up for. */
  mine: readonly string[]
  /** All shifts of the event. */
  shifts: readonly ShiftDto[]
  now: Date
  eventStatus: EventStatus
}

export interface ShiftCardState {
  filled: { count: number, capacity: number, full: boolean }
  mine: boolean
  /** Starts at or before `now`: helpers can no longer change it. */
  started: boolean
  /** Own shifts this one overlaps (touching ends do not count), never itself. */
  overlapsOwn: ShiftDto[]
  action: ShiftAction
}

function range(shift: Pick<ShiftDto, 'startsAt' | 'endsAt'>) {
  return { startsAt: new Date(shift.startsAt), endsAt: new Date(shift.endsAt) };
}

/**
 * State of one shift card for a helper.
 *
 * Action precedence: no action (`none`) when the event is not ongoing or the shift has started (a helper may act only
 * strictly before the start, `now < startsAt`); then own shift: `signOut`; for a shift of others: `full`, then
 * `blocked` (2+ own overlaps), then `switch` (exactly 1 own overlap), then `signUp`.
 */
export function shiftCardState(shift: ShiftDto, ctx: ShiftCardContext): ShiftCardState {
  const mine = ctx.mine.includes(shift.id);
  const started = ctx.now.getTime() >= new Date(shift.startsAt).getTime();
  const full = shift.count >= shift.capacity;
  const own = new Set(ctx.mine);
  const overlapsOwn = ctx.shifts.filter(s => s.id !== shift.id && own.has(s.id) && rangesOverlap(range(s), range(shift)));
  let action: ShiftAction;
  if (ctx.eventStatus !== EVENT_STATUS.ONGOING || started) {
    action = 'none';
  }
  else if (mine) {
    action = 'signOut';
  }
  else if (full) {
    action = 'full';
  }
  else if (overlapsOwn.length >= 2) {
    action = 'blocked';
  }
  else if (overlapsOwn.length === 1) {
    action = 'switch';
  }
  else {
    action = 'signUp';
  }
  return { filled: { count: shift.count, capacity: shift.capacity, full }, mine, started, overlapsOwn, action };
}

/** The one own shift to switch from; null unless exactly one overlaps. */
export function switchSource(overlaps: readonly ShiftDto[]): ShiftDto | null {
  return overlaps.length === 1 ? overlaps[0]! : null;
}

function byStart(a: ShiftDto, b: ShiftDto): number {
  return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
    || new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime()
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function ownShifts(shifts: readonly ShiftDto[], mine: readonly string[]): ShiftDto[] {
  const own = new Set(mine);
  return shifts.filter(s => own.has(s.id));
}

/** A shift counts as upcoming until it has ended (a running shift is still the current one). */
function isUpcoming(shift: ShiftDto, now: Date): boolean {
  return new Date(shift.endsAt).getTime() > now.getTime();
}

/** The next own shift: the earliest own shift that has not ended at `now` (a running one included); null if none. */
export function nextOwnShift(shifts: readonly ShiftDto[], mine: readonly string[], now: Date): ShiftDto | null {
  return ownShifts(shifts, mine).filter(s => isUpcoming(s, now)).sort(byStart)[0] ?? null;
}

export interface OwnShiftItem {
  shift: ShiftDto
  /** The next own shift (only one item overall). */
  next: boolean
}

export interface OwnShiftDay {
  /** Start day in the event zone, `YYYY-MM-DD`. */
  date: string
  items: OwnShiftItem[]
}

export interface OwnShiftGroups {
  /** Ascending by start. */
  upcoming: OwnShiftDay[]
  /** Descending by start. */
  past: OwnShiftDay[]
}

function groupByDay(shifts: ShiftDto[], next: ShiftDto | null, zone: string): OwnShiftDay[] {
  const days: OwnShiftDay[] = [];
  for (const shift of shifts) {
    const date = instantToLocal(new Date(shift.startsAt), zone).date;
    let day = days.find(d => d.date === date);
    if (!day) {
      day = { date, items: [] };
      days.push(day);
    }
    day.items.push({ shift, next: shift === next });
  }
  return days;
}

/** Own shifts split into upcoming (ascending) and past (descending), each grouped by start day in the zone (a shift across midnight stays on its start day); the next one is marked. */
export function groupOwnShifts(shifts: readonly ShiftDto[], mine: readonly string[], now: Date, timezone: string): OwnShiftGroups {
  const own = ownShifts(shifts, mine).sort(byStart);
  const upcoming = own.filter(s => isUpcoming(s, now));
  const past = own.filter(s => !isUpcoming(s, now)).reverse();
  return { upcoming: groupByDay(upcoming, upcoming[0] ?? null, timezone), past: groupByDay(past, null, timezone) };
}

export interface StationShifts {
  station: StationDto
  shifts: ShiftDto[]
}

/** Stations with at least one shift that starts on the day (name order, case-insensitive, id as tie-break), their shifts by start, then end. Shifts of unknown stations are ignored. */
export function groupShiftsByStation(shifts: readonly ShiftDto[], stations: readonly StationDto[], dayDate: string, timezone: string): StationShifts[] {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const ofDay = shiftsOfDay(shifts, dayDate, timezone);
  return [...stations]
    .sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(station => ({ station, shifts: ofDay.filter(s => s.stationId === station.id).sort(byStart) }))
    .filter(g => g.shifts.length > 0);
}
