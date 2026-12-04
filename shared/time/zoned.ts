export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export type LocalTime = Omit<ZonedParts, 'second'>;

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    partsFormatters.set(zone, f);
  }
  return f;
}

/** Wall clock of the instant in the given IANA zone. */
export function instantToZoned(instant: Date, zone: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(zone).formatToParts(instant)) {
    if (p.type !== 'literal') {
      out[p.type] = Number(p.value);
    }
  }
  return {
    year: out.year!,
    month: out.month!,
    day: out.day!,
    hour: out.hour! % 24,
    minute: out.minute!,
    second: out.second!,
  };
}

function wallAsUtcMs(p: ZonedParts): number {
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Offset of the zone from UTC in ms at the given instant. */
function offsetMs(instant: Date, zone: string): number {
  const ms = Math.floor(instant.getTime() / 1000) * 1000;
  return wallAsUtcMs(instantToZoned(new Date(ms), zone)) - ms;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Instant for a wall clock time in the zone. A time in a spring-forward gap resolves to the
 * instant after the gap; an ambiguous time resolves to the first occurrence.
 */
export function zonedToInstant(local: LocalTime, zone: string): Date {
  const wall = wallAsUtcMs({ ...local, second: 0 });
  const before = offsetMs(new Date(wall - DAY_MS), zone);
  const after = offsetMs(new Date(wall + DAY_MS), zone);
  const candidates = [...new Set([before, after])]
    .map(o => wall - o)
    .filter(ms => offsetMs(new Date(ms), zone) === wall - ms)
    .sort((a, b) => a - b);
  // No valid candidate: gap. Use the offset in force before the gap.
  return new Date(candidates[0] ?? wall - before);
}

/** Adds calendar days in the zone and keeps the wall clock time. */
export function addDays(instant: Date, days: number, zone: string): Date {
  const p = instantToZoned(instant, zone);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  const result = zonedToInstant(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: p.hour,
      minute: p.minute,
    },
    zone,
  );
  return new Date(result.getTime() + p.second * 1000);
}
