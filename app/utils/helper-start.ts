/** Index of the day the `?day=` query names (exact `YYYY-MM-DD` of one of the days); null for anything else. */
export function dayIndexForQuery(days: readonly { date: string }[], query: unknown): number | null {
  const value = Array.isArray(query) ? query[0] : query;
  if (typeof value !== 'string') {
    return null;
  }
  const index = days.findIndex(d => d.date === value);
  return index === -1 ? null : index;
}

/** Link of a shift to its day on the shifts page. */
export function shiftDayLink(eventId: string, date: string): string {
  return `/helper/events/${encodeURIComponent(eventId)}/shifts?day=${date}`;
}

/** `/helper`: the event page to jump to when the person has exactly one event, otherwise null (list or empty state). */
export function helperHomeRedirect(events: readonly { id: string }[]): string | null {
  const [only] = events;
  return events.length === 1 && only ? `/helper/events/${encodeURIComponent(only.id)}` : null;
}
