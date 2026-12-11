// Public entry point of the events module: other modules import only from here.
export {
  assertEventWritable,
  EventArchivedError,
  EventHasAssignmentsError,
  EventNotFoundError,
  EventStartInPastError,
  getEvent,
  loadEventForKeyShare,
} from './event';
export type { Event } from './event';
export {
  createEvent,
  getEventForMember,
  listEventsForPerson,
  setEventStatus,
  updateEvent,
} from './service';
export type { EventForMember } from './service';
export {
  InvalidAddressError,
  MemberIsManagerError,
  MemberNotFoundError,
  OwnerProtectedError,
  TooManyMembersError,
} from './entities/members';
export type { MemberFlags } from './entities/members';
export { addMembers, listMembers, removeMember, setMemberRole } from './service/members';
export type { AddMembersEntry, Member } from './service/members';
export {
  InvitationNotAllowedError,
  InvitationRateLimitedError,
  INVITATION_RESEND_INTERVAL_MS,
} from './entities/invitations';
export { recordInvitationResult, resendInvitation } from './service/invitations';
export type { InvitationDeps } from './service/invitations';
