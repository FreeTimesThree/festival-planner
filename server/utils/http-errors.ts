import { ForbiddenError, IDENTITY_LIMITS, InvalidCodeError, TooManyRequestsError, UnauthenticatedError } from '#modules/identity';
import {
  EventArchivedError,
  EventHasAssignmentsError,
  EventNotFoundError,
  EventStartInPastError,
  InvalidAddressError,
  InvitationNotAllowedError,
  InvitationRateLimitedError,
  MemberIsManagerError,
  MemberNotFoundError,
  OwnerProtectedError,
  TooManyMembersError,
} from '#modules/events';
import {
  AlreadySignedUpError,
  EventNotOngoingError,
  NotManagerError,
  NameRequiredError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  ShiftFullError,
  ShiftNotFoundError as AssignmentShiftNotFoundError,
  ShiftStartedError,
} from '#modules/assignments';
import {
  ShiftCapacityBelowAssignmentsError,
  ShiftChangeConflictError,
  ShiftHasAssignmentsError,
  ShiftNotFoundError,
  ShiftStationNotFoundError,
} from '#modules/shifts';
import { StationHasAssignmentsError, StationNotFoundError } from '#modules/stations';
import { ERROR_CODE } from '#shared/domain';
import { ValidationError } from '#shared/errors';

export interface HttpErrorResponse {
  status: number
  headers: Record<string, string>
  body: { code: string, [key: string]: unknown }
}

/** Single mapping from thrown errors to HTTP. Unknown errors give a bare 500 and only their class/code is logged. */
export function toHttpError(err: unknown): HttpErrorResponse {
  if (err instanceof ValidationError) {
    return { status: 400, headers: {}, body: { code: ERROR_CODE.VALIDATION_ERROR, issues: err.issues } };
  }
  if (err instanceof UnauthenticatedError) {
    return { status: 401, headers: {}, body: { code: ERROR_CODE.UNAUTHENTICATED } };
  }
  if (err instanceof InvalidCodeError) {
    return { status: 401, headers: {}, body: { code: ERROR_CODE.INVALID_CODE } };
  }
  if (err instanceof ForbiddenError) {
    return { status: 403, headers: {}, body: { code: ERROR_CODE.FORBIDDEN } };
  }
  // Role and membership failures of the assignments module look like every other denial: no hint about existence or role.
  if (err instanceof NotMemberError || err instanceof NotManagerError) {
    return { status: 403, headers: {}, body: { code: ERROR_CODE.FORBIDDEN } };
  }
  // An unknown event looks like "not a member": no hint whether it exists.
  if (err instanceof EventNotFoundError) {
    return { status: 403, headers: {}, body: { code: ERROR_CODE.FORBIDDEN } };
  }
  if (err instanceof EventStartInPastError) {
    return { status: 400, headers: {}, body: { code: ERROR_CODE.EVENT_START_IN_PAST } };
  }
  if (err instanceof EventArchivedError) {
    return { status: 409, headers: {}, body: { code: ERROR_CODE.EVENT_ARCHIVED } };
  }
  if (err instanceof EventHasAssignmentsError) {
    return { status: 409, headers: {}, body: { code: ERROR_CODE.EVENT_HAS_ASSIGNMENTS } };
  }
  // Unknown, malformed or foreign person id: the same denial as an unknown event (and as the login routes).
  if (err instanceof MemberNotFoundError) {
    return { status: 403, headers: {}, body: { code: ERROR_CODE.FORBIDDEN } };
  }
  if (err instanceof OwnerProtectedError || err instanceof MemberIsManagerError) {
    return { status: 409, headers: {}, body: { code: err.code } };
  }
  if (err instanceof InvitationNotAllowedError) {
    return { status: 409, headers: {}, body: { code: err.code } };
  }
  // Own limit of the resend (per person), unrelated to the login limits: the exact wait is no secret here.
  if (err instanceof InvitationRateLimitedError) {
    const seconds = Math.max(1, Math.ceil((err.retryAt.getTime() - Date.now()) / 1000));
    return {
      status: 429,
      headers: { 'Retry-After': String(seconds) },
      body: { code: ERROR_CODE.TOO_MANY_REQUESTS, retryAt: err.retryAt.toISOString() },
    };
  }
  if (err instanceof TooManyMembersError) {
    return { status: 400, headers: {}, body: { code: err.code, count: err.count, max: err.max } };
  }
  // Positions in the request only, never the entries themselves.
  if (err instanceof InvalidAddressError) {
    return { status: 400, headers: {}, body: { code: err.code, positions: err.positions } };
  }
  // Unknown id and an id of another event look the same: no leak across events.
  if (
    err instanceof ShiftNotFoundError
    || err instanceof AssignmentShiftNotFoundError
    || err instanceof ShiftStationNotFoundError
    || err instanceof StationNotFoundError
  ) {
    return { status: 404, headers: {}, body: { code: ERROR_CODE.NOT_FOUND } };
  }
  if (err instanceof ShiftChangeConflictError) {
    return { status: 409, headers: {}, body: { code: err.code, conflictCount: err.conflicts.length } };
  }
  if (err instanceof ShiftCapacityBelowAssignmentsError) {
    return { status: 409, headers: {}, body: { code: err.code, count: err.count } };
  }
  if (err instanceof ShiftHasAssignmentsError || err instanceof StationHasAssignmentsError) {
    return { status: 409, headers: {}, body: { code: err.code, count: err.count } };
  }
  if (err instanceof OverlapError) {
    const { shiftId, stationId, stationName, startsAt, endsAt } = err.conflict;
    return {
      status: 409,
      headers: {},
      body: {
        code: ERROR_CODE.OVERLAP,
        conflict: { shiftId, stationId, stationName, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      },
    };
  }
  if (err instanceof ShiftFullError) {
    return { status: 409, headers: {}, body: { code: ERROR_CODE.SHIFT_FULL, capacity: err.capacity, current: err.current } };
  }
  if (
    err instanceof ShiftStartedError
    || err instanceof AlreadySignedUpError
    || err instanceof NotSignedUpError
    || err instanceof NameRequiredError
    || err instanceof EventNotOngoingError
  ) {
    return { status: 409, headers: {}, body: { code: err.code } };
  }
  if (err instanceof TooManyRequestsError) {
    return {
      status: 429,
      // Deliberately coarse: the minimum pause, never the exact wait (which would say which limit was hit).
      headers: { 'Retry-After': String(Math.ceil(IDENTITY_LIMITS.minPauseMs / 1000)) },
      body: { code: ERROR_CODE.TOO_MANY_REQUESTS },
    };
  }
  // No message text: it may contain personal data. The first stack frame holds only a function and file
  // position, so it tells where the error came from without carrying any input.
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined;
  const at = err instanceof Error ? err.stack?.split('\n')[1]?.trim() : undefined;
  console.error('Unhandled error', { class: err instanceof Error ? err.constructor.name : typeof err, code, at });
  return { status: 500, headers: {}, body: { code: ERROR_CODE.INTERNAL_ERROR } };
}
