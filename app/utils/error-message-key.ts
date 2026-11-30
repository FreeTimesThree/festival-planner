/** API error codes (`body.code`, see `server/utils/http-errors.ts`) that have their own message. */
const KNOWN_CODES = [
  'validation_error', 'unauthenticated', 'invalid_code', 'forbidden', 'not_found', 'too_many_requests',
  'event_archived', 'event_has_assignments', 'event_start_in_past', 'station_has_assignments',
  'shift_change_conflict', 'shift_capacity_below_assignments', 'shift_has_assignments',
  'owner_protected', 'member_is_manager', 'too_many_members', 'invalid_address', 'member_not_found',
  'invitation_not_allowed',
] as const

export const GENERIC_ERROR_KEY = 'errors.generic'

const known = new Set<string>(KNOWN_CODES)

/** i18n key `errors.<code>` for a known API error code, the generic key otherwise. */
export function errorMessageKey(code: string | null | undefined): string {
  return code && known.has(code) ? `errors.${code}` : GENERIC_ERROR_KEY
}
