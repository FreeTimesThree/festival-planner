import type { Locale } from '#shared/domain';
import { formatDate, formatTime, instantToLocal } from '#shared/time';
import type { EventDto } from '~/composables/api-types';

/**
 * Start and last day in the event's zone, plus a time only where it is not the whole-day case (start not 00:00, end not
 * 00:00 of the following day); the stored end is the end of the last day, so one millisecond is taken off then.
 * `10.07.2026 10:00 – 20:00` on one day, `10.07.2026 10:00 – 12.07.2026 20:00` across days.
 */
export function eventDateRange(event: Pick<EventDto, 'startsAt' | 'endsAt' | 'timezone'>, locale: Locale): string {
  const zone = event.timezone;
  const start = new Date(event.startsAt);
  const end = new Date(event.endsAt);
  const startTimed = instantToLocal(start, zone).time !== '00:00';
  const endTimed = instantToLocal(end, zone).time !== '00:00';
  const first = formatDate(start, zone, locale);
  const last = formatDate(endTimed ? end : new Date(end.getTime() - 1), zone, locale);
  const t1 = startTimed ? formatTime(start, zone, locale) : '';
  const t2 = endTimed ? formatTime(end, zone, locale) : '';
  if (first === last && startTimed && endTimed) {
    return `${first} ${t1} – ${t2}`;
  }
  const left = startTimed ? `${first} ${t1}` : first;
  const right = endTimed ? `${last} ${t2}` : last;
  return left === right ? left : `${left} – ${right}`;
}

/** Key below `events.role.` (the owner is also a manager but shown as owner). */
export function eventRoleKey(event: Pick<EventDto, 'isOwner'>): 'owner' | 'manager' {
  return event.isOwner ? 'owner' : 'manager';
}

/** The one-line summary below an event name. */
export function eventMeta(...parts: string[]): string {
  return parts.join(' · ');
}
