/** API error codes (`body.code`, see `server/utils/http-errors.ts`) that have their own message. */
const KNOWN_CODES = [
  'validation_error', 'unauthenticated', 'invalid_code', 'forbidden', 'not_found', 'too_many_requests',
  'event_archived', 'event_has_assignments', 'event_start_in_past', 'slot_change_conflict', 'slot_has_assignments',
  'station_has_assignments', 'station_slot_has_assignments', 'floater_station_protected',
  'floater_has_no_staffing', 'floater_station_exists', 'station_selection_invalid',
] as const

export const GENERIC_ERROR_KEY = 'errors.generic'

const known = new Set<string>(KNOWN_CODES)

/** i18n key `errors.<code>` for a known API error code, the generic key otherwise. */
export function errorMessageKey(code: string | null | undefined): string {
  return code && known.has(code) ? `errors.${code}` : GENERIC_ERROR_KEY
}
