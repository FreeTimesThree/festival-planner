import { CLIENT_ERROR_CODES } from '#shared/domain';

export const GENERIC_ERROR_KEY = 'errors.generic';

const known = new Set<string>(CLIENT_ERROR_CODES);

/** i18n key `errors.<code>` for a known API error code, the generic key otherwise. */
export function errorMessageKey(code: string | null | undefined): string {
  return code && known.has(code) ? `errors.${code}` : GENERIC_ERROR_KEY;
}
