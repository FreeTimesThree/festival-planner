import { MANAGER_HOME } from '~/utils/auth-guard';

/** The part of an event the landing decision needs (a subset of `EventDto`). */
export interface LandingEvent {
  id: string
  isManager: boolean
  isOwner: boolean
}

/**
 * Where a signed-in person lands: the manager area if they manage or own any event,
 * the helper page of their only event if they have exactly one, otherwise the helper overview.
 */
export function landingTarget(events: readonly LandingEvent[]): string {
  if (events.some(event => event.isManager || event.isOwner)) {
    return MANAGER_HOME;
  }
  const [only] = events;
  if (events.length === 1 && only) {
    return `/helper/events/${encodeURIComponent(only.id)}`;
  }
  return '/helper';
}

/** Loads the person's events and returns the landing target; falls back to the manager area if loading fails. */
export async function resolveLanding(listEvents: () => Promise<readonly LandingEvent[]>): Promise<string> {
  try {
    return landingTarget(await listEvents());
  }
  catch {
    return MANAGER_HOME;
  }
}
