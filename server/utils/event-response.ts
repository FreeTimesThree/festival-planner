import type { Event } from '#modules/events';

/** What the screens need of an event, plus the caller's own flags. No owner id, no other person's data. */
export function eventResponse(row: Event, flags: { isManager: boolean, isOwner: boolean }) {
  return {
    id: row.id,
    name: row.name,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    timezone: row.timezone,
    status: row.status,
    locales: row.locales,
    defaultLocale: row.defaultLocale,
    isManager: flags.isManager,
    isOwner: flags.isOwner,
  };
}
