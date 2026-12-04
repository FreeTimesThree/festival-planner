export interface MenuEntry {
  /** Key below `nav.` in the locale files. */
  labelKey: string
  /** Shown instead of the translated label when set (the event name). */
  label?: string
  to: string
}

/**
 * The manager menu entries; they exist only while an event is open. "Home" lists all events, the entry
 * for the event itself carries the event's name (fallback: the translated "Overview").
 */
export function managerMenu(eventId: string | null, eventName: string | null = null): MenuEntry[] {
  if (!eventId) {
    return [];
  }
  const base = `/manager/events/${encodeURIComponent(eventId)}`;
  return [
    { labelKey: 'nav.home', to: '/manager' },
    { labelKey: 'nav.overview', label: eventName || undefined, to: base },
    { labelKey: 'nav.stations', to: `${base}/stations` },
    { labelKey: 'nav.daysAndShifts', to: `${base}/days` },
    { labelKey: 'nav.team', to: `${base}/team` },
    { labelKey: 'nav.myShifts', to: `/helper/events/${encodeURIComponent(eventId)}` },
  ];
}
