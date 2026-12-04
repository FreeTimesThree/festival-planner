import { getHeader } from 'h3';
import type { H3Event } from 'h3';
import { bestLocale, isLocale, type Locale } from '#shared/domain/locale';

/** Language of the request: a valid body value, else `Accept-Language`, else undefined (the service then decides). */
export function resolveRequestLocale(event: H3Event, bodyLocale?: unknown): Locale | undefined {
  if (isLocale(bodyLocale)) {
    return bodyLocale;
  }
  return bestLocale(getHeader(event, 'accept-language')) ?? undefined;
}
