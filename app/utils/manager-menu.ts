export interface MenuEntry {
  /** Key below `nav.` in the locale files. */
  labelKey: string
  to: string
}

/** The manager menu entries of this plan; they exist only while an event is open. */
export function managerMenu(eventId: string | null): MenuEntry[] {
  if (!eventId) return []
  const base = `/manager/events/${encodeURIComponent(eventId)}`
  return [
    { labelKey: 'nav.overview', to: base },
    { labelKey: 'nav.stations', to: `${base}/stations` },
    { labelKey: 'nav.daysAndShifts', to: `${base}/days` },
  ]
}
