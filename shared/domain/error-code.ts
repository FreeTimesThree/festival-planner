import type { ObjectValues } from '#shared/types';

/** Every API error code (`body.code`) and error class code in one place. The key is the upper-case form of the value. */
export const ERROR_CODE = {
  // Identity and session
  UNAUTHENTICATED: 'unauthenticated',
  INVALID_CODE: 'invalid_code',
  FORBIDDEN: 'forbidden',
  NOT_MANAGER: 'not_manager',
  NOT_MEMBER: 'not_member',
  PERSON_NOT_FOUND: 'person_not_found',
  TOO_MANY_REQUESTS: 'too_many_requests',

  // Events and members
  EVENT_NOT_FOUND: 'event_not_found',
  EVENT_ARCHIVED: 'event_archived',
  EVENT_HAS_ASSIGNMENTS: 'event_has_assignments',
  EVENT_START_IN_PAST: 'event_start_in_past',
  EVENT_NOT_ONGOING: 'event_not_ongoing',
  OWNER_PROTECTED: 'owner_protected',
  MEMBER_IS_MANAGER: 'member_is_manager',
  MEMBER_NOT_FOUND: 'member_not_found',
  TOO_MANY_MEMBERS: 'too_many_members',
  INVALID_ADDRESS: 'invalid_address',
  INVITATION_NOT_ALLOWED: 'invitation_not_allowed',
  INVITATION_RATE_LIMITED: 'invitation_rate_limited',

  // Stations and shifts
  STATION_NOT_FOUND: 'station_not_found',
  STATION_HAS_ASSIGNMENTS: 'station_has_assignments',
  SHIFT_NOT_FOUND: 'shift_not_found',
  SHIFT_HAS_ASSIGNMENTS: 'shift_has_assignments',
  SHIFT_CHANGE_CONFLICT: 'shift_change_conflict',
  SHIFT_CAPACITY_BELOW_ASSIGNMENTS: 'shift_capacity_below_assignments',

  // Assignments
  OVERLAP: 'overlap',
  SHIFT_FULL: 'shift_full',
  SHIFT_STARTED: 'shift_started',
  ALREADY_SIGNED_UP: 'already_signed_up',
  NOT_SIGNED_UP: 'not_signed_up',
  NAME_REQUIRED: 'name_required',

  // Messaging
  MAIL_CONFIG_ERROR: 'mail_config_error',
  TEMPLATE_ERROR: 'template_error',

  // Generic
  VALIDATION_ERROR: 'validation_error',
  NOT_FOUND: 'not_found',
  INTERNAL_ERROR: 'internal_error',
} as const;
export type ErrorCode = ObjectValues<typeof ERROR_CODE>;

/** Codes that reach a client and have a UI message (`errors.<code>`). The only place this set is kept. */
export const CLIENT_ERROR_CODES: readonly ErrorCode[] = [
  ERROR_CODE.VALIDATION_ERROR,
  ERROR_CODE.UNAUTHENTICATED,
  ERROR_CODE.INVALID_CODE,
  ERROR_CODE.FORBIDDEN,
  ERROR_CODE.NOT_FOUND,
  ERROR_CODE.TOO_MANY_REQUESTS,
  ERROR_CODE.EVENT_ARCHIVED,
  ERROR_CODE.EVENT_HAS_ASSIGNMENTS,
  ERROR_CODE.EVENT_START_IN_PAST,
  ERROR_CODE.STATION_HAS_ASSIGNMENTS,
  ERROR_CODE.SHIFT_CHANGE_CONFLICT,
  ERROR_CODE.SHIFT_CAPACITY_BELOW_ASSIGNMENTS,
  ERROR_CODE.SHIFT_HAS_ASSIGNMENTS,
  ERROR_CODE.OWNER_PROTECTED,
  ERROR_CODE.MEMBER_IS_MANAGER,
  ERROR_CODE.TOO_MANY_MEMBERS,
  ERROR_CODE.INVALID_ADDRESS,
  ERROR_CODE.MEMBER_NOT_FOUND,
  ERROR_CODE.INVITATION_NOT_ALLOWED,
  ERROR_CODE.OVERLAP,
  ERROR_CODE.SHIFT_FULL,
  ERROR_CODE.SHIFT_STARTED,
  ERROR_CODE.ALREADY_SIGNED_UP,
  ERROR_CODE.NOT_SIGNED_UP,
  ERROR_CODE.EVENT_NOT_ONGOING,
  ERROR_CODE.NAME_REQUIRED,
];
