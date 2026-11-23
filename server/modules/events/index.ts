// Public entry point of the events module: other modules import only from here.
export {
  assertEventWritable,
  EventArchivedError,
  EventHasAssignmentsError,
  EventNotFoundError,
  EventStartInPastError,
  getEvent,
} from './event'
export type { Event } from './event'
export {
  createEvent,
  getEventForMember,
  listEventsForPerson,
  setEventStatus,
  updateEvent,
} from './service'
export type { EventForMember } from './service'
