import { EVENT_STATUS } from '#shared/domain';
import type { EventDto } from '~/composables/api-types';

export interface EventActions {
  /** Edit name, dates and languages (managers; archived events are read-only). */
  edit: boolean
  /** Owner: concept to ongoing. */
  open: boolean
  /** Owner: ongoing back to concept (the API refuses with `event_has_assignments` once there are sign-ups). */
  backToConcept: boolean
  /** Next steps for a new event (concept status). */
  nextSteps: boolean
}

export interface NextStep {
  /** Key below `nav.` in the locale files. */
  labelKey: 'nav.stations' | 'nav.daysAndShifts'
  to: string
}

/** The primary guidance button: stations while the event has none, then days and shifts. */
export function nextStep(eventId: string, hasStations: boolean): NextStep {
  const base = `/manager/events/${encodeURIComponent(eventId)}`;
  return hasStations
    ? { labelKey: 'nav.daysAndShifts', to: `${base}/days` }
    : { labelKey: 'nav.stations', to: `${base}/stations` };
}

/** Which buttons and hints the overview offers; the API stays the authority and its refusals are shown. */
export function eventActions(event: Pick<EventDto, 'status' | 'isManager' | 'isOwner'>): EventActions {
  const archived = event.status === EVENT_STATUS.ARCHIVED;
  return {
    edit: (event.isManager || event.isOwner) && !archived,
    open: event.isOwner && event.status === EVENT_STATUS.CONCEPT,
    backToConcept: event.isOwner && event.status === EVENT_STATUS.ONGOING,
    nextSteps: event.status === EVENT_STATUS.CONCEPT,
  };
}
