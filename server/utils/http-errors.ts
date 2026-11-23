import { ForbiddenError, IDENTITY_LIMITS, InvalidCodeError, TooManyRequestsError, UnauthenticatedError } from '#modules/identity'
import { EventArchivedError, EventHasAssignmentsError, EventNotFoundError, EventStartInPastError } from '#modules/events'
import { SlotNotFoundError, StationNotFoundError } from '#modules/assignments'
import { SlotChangeConflictError, SlotHasAssignmentsError } from '#modules/slots'
import {
  FloaterHasNoStaffingError,
  FloaterStationProtectedError,
  StationHasAssignmentsError,
  StationSelectionError,
  StationSlotHasAssignmentsError,
} from '#modules/stations'
import { ValidationError } from '#shared/errors'

export interface HttpErrorResponse {
  status: number
  headers: Record<string, string>
  body: { code: string, [key: string]: unknown }
}

/** Single mapping from thrown errors to HTTP. Unknown errors give a bare 500 and only their class/code is logged. */
export function toHttpError(err: unknown): HttpErrorResponse {
  if (err instanceof ValidationError) return { status: 400, headers: {}, body: { code: 'validation_error', issues: err.issues } }
  if (err instanceof UnauthenticatedError) return { status: 401, headers: {}, body: { code: 'unauthenticated' } }
  if (err instanceof InvalidCodeError) return { status: 401, headers: {}, body: { code: 'invalid_code' } }
  if (err instanceof ForbiddenError) return { status: 403, headers: {}, body: { code: 'forbidden' } }
  // An unknown event looks like "not a member": no hint whether it exists.
  if (err instanceof EventNotFoundError) return { status: 403, headers: {}, body: { code: 'forbidden' } }
  if (err instanceof EventStartInPastError) return { status: 400, headers: {}, body: { code: 'event_start_in_past' } }
  if (err instanceof EventArchivedError) return { status: 409, headers: {}, body: { code: 'event_archived' } }
  if (err instanceof EventHasAssignmentsError) return { status: 409, headers: {}, body: { code: 'event_has_assignments' } }
  // Unknown id and an id of another event look the same: no leak across events.
  if (err instanceof SlotNotFoundError || err instanceof StationNotFoundError) return { status: 404, headers: {}, body: { code: 'not_found' } }
  if (err instanceof SlotChangeConflictError) return { status: 409, headers: {}, body: { code: err.code, conflictCount: err.conflicts.length } }
  if (
    err instanceof SlotHasAssignmentsError
    || err instanceof StationHasAssignmentsError
    || err instanceof StationSlotHasAssignmentsError
    || err instanceof FloaterStationProtectedError
    || err instanceof FloaterHasNoStaffingError
  ) return { status: 409, headers: {}, body: { code: err.code } }
  if (err instanceof StationSelectionError) return { status: 400, headers: {}, body: { code: err.code } }
  if (err instanceof TooManyRequestsError) {
    return {
      status: 429,
      // Deliberately coarse: the minimum pause, never the exact wait (which would say which limit was hit).
      headers: { 'Retry-After': String(Math.ceil(IDENTITY_LIMITS.minPauseMs / 1000)) },
      body: { code: 'too_many_requests' },
    }
  }
  // No message text: it may contain personal data. The first stack frame holds only a function and file
  // position, so it tells where the error came from without carrying any input.
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined
  const at = err instanceof Error ? err.stack?.split('\n')[1]?.trim() : undefined
  console.error('Unhandled error', { class: err instanceof Error ? err.constructor.name : typeof err, code, at })
  return { status: 500, headers: {}, body: { code: 'internal_error' } }
}
