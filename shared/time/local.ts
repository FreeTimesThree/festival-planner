import { instantToZoned, zonedToInstant } from './zoned';

export interface LocalDateTime {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM (24 h) */
  time: string
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Instant for the values of the native date and time inputs, interpreted in the given zone (never in
 * the process or browser zone). The time `24:00` means 00:00 of the next day.
 * DST: a time in the spring gap resolves to the next valid time, an ambiguous autumn time to the
 * first occurrence (both from `zonedToInstant`).
 */
export function localToInstant(date: string, time: string, zone: string): Date {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) {
    throw new RangeError(`Invalid local date/time: ${date} ${time}`);
  }
  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  let hour = Number(t[1]);
  const minute = Number(t[2]);
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) {
    throw new RangeError(`Invalid time: ${time}`);
  }
  let dayOffset = 0;
  if (hour === 24) {
    hour = 0;
    dayOffset = 1;
  }
  // Date.UTC normalises the day overflow (month end, year end); only used as a calendar calculation.
  const cal = new Date(Date.UTC(year, month - 1, day + dayOffset));
  return zonedToInstant(
    { year: cal.getUTCFullYear(), month: cal.getUTCMonth() + 1, day: cal.getUTCDate(), hour, minute },
    zone,
  );
}

/** Date and time strings for the native inputs, in the given zone. */
export function instantToLocal(instant: Date, zone: string): LocalDateTime {
  const p = instantToZoned(instant, zone);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}
