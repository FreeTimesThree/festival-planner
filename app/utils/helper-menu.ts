import type { MenuEntry } from './manager-menu';

/** The helper area is every route path under `/helper`. */
export function isHelperPath(path: string): boolean {
  return path === '/helper' || path.startsWith('/helper/');
}

/** The helper menu entries; they exist only while an event is open. */
export function helperMenu(eventId: string | null, _eventName: string | null = null): MenuEntry[] {
  if (!eventId) {
    return [];
  }
  const base = `/helper/events/${encodeURIComponent(eventId)}`;
  return [
    { labelKey: 'nav.myShifts', to: base },
    { labelKey: 'nav.shifts', to: `${base}/shifts` },
  ];
}
