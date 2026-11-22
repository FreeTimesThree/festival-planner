import { EVENT_STATUS } from '#shared/domain'
import type { EventDto } from '~/composables/api-types'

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

/** Which buttons and hints the overview offers; the API stays the authority and its refusals are shown. */
export function eventActions(event: Pick<EventDto, 'status' | 'isManager' | 'isOwner'>): EventActions {
  const archived = event.status === EVENT_STATUS.ARCHIVED
  return {
    edit: (event.isManager || event.isOwner) && !archived,
    open: event.isOwner && event.status === EVENT_STATUS.CONCEPT,
    backToConcept: event.isOwner && event.status === EVENT_STATUS.ONGOING,
    nextSteps: event.status === EVENT_STATUS.CONCEPT,
  }
}
