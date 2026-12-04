/** Calendar day arithmetic on `YYYY-MM-DD` strings; independent of any time zone. */
function shift(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Target of "+ Aufbau": the day before the first shown day. */
export function dayBefore(firstShownDay: string): string {
  return shift(firstShownDay, -1);
}

/** Target of "+ Abbau": the day after the last shown day. */
export function dayAfter(lastShownDay: string): string {
  return shift(lastShownDay, 1);
}
