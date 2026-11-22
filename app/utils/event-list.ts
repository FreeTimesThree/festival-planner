import type { Locale } from '#shared/domain'
import { formatDate } from '#shared/time'
import type { EventDto } from '~/composables/api-types'

/** Start and last day in the event's zone; the stored end is the end of the last day, so one millisecond is taken off. */
export function eventDateRange(event: Pick<EventDto, 'startsAt' | 'endsAt' | 'timezone'>, locale: Locale): string {
  const first = formatDate(new Date(event.startsAt), event.timezone, locale)
  const last = formatDate(new Date(new Date(event.endsAt).getTime() - 1), event.timezone, locale)
  return first === last ? first : `${first} – ${last}`
}

/** Key below `events.role.` (the owner is also a manager but shown as owner). */
export function eventRoleKey(event: Pick<EventDto, 'isOwner'>): 'owner' | 'manager' {
  return event.isOwner ? 'owner' : 'manager'
}

/** The one-line summary below an event name. */
export function eventMeta(...parts: string[]): string {
  return parts.join(' · ')
}
