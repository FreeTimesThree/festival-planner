import { instantToLocal, PHASE, type Phase, type TimeRange } from '#shared/time';
import { dayAfter, dayBefore } from './calendar-days';

export interface ShiftDay<T extends TimeRange> {
  /** YYYY-MM-DD in the event zone */
  date: string
  phase: Phase
  outsideEvent: boolean
  shifts: T[]
}

/**
 * Days of the event (start day to end day in the zone) with their shifts sorted by start, plus days
 * before/after the event only where shifts exist. A shift is listed on the day it starts. An event
 * ending exactly at midnight does not include the following day.
 */
export function groupShiftsByDay<T extends TimeRange>(shifts: readonly T[], event: TimeRange, zone: string): ShiftDay<T>[] {
  const firstDay = instantToLocal(event.startsAt, zone).date;
  const end = instantToLocal(event.endsAt, zone);
  const lastDay = end.date > firstDay && end.time === '00:00' ? dayBefore(end.date) : end.date;

  const byDay = new Map<string, T[]>();
  for (const shift of shifts) {
    const date = instantToLocal(shift.startsAt, zone).date;
    const list = byDay.get(date);
    if (list) {
      list.push(shift);
    }
    else {
      byDay.set(date, [shift]);
    }
  }

  const dates = new Set(byDay.keys());
  for (let d = firstDay; d <= lastDay; d = dayAfter(d)) {
    dates.add(d);
  }

  return [...dates].sort().map((date) => {
    const phase = date < firstDay ? PHASE.SETUP : date > lastDay ? PHASE.TEARDOWN : PHASE.EVENT;
    const dayShifts = (byDay.get(date) ?? []).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    return { date, phase, outsideEvent: phase !== PHASE.EVENT, shifts: dayShifts };
  });
}
