import { LOCALE, type Locale } from '#shared/domain/locale';

/** Day first and 24 hours in both languages (European festival). */
const INTL_TAG = { [LOCALE.DE]: 'de-DE', [LOCALE.EN]: 'en-GB' } as const satisfies Record<Locale, string>;

function formatter(locale: Locale, zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: zone, hourCycle: 'h23', ...options });
}

/** de: 12.07.2026, en: 12/07/2026 */
export function formatDate(instant: Date, zone: string, locale: Locale): string {
  return formatter(locale, zone, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(instant);
}

/** 14:30 (24 h) */
export function formatTime(instant: Date, zone: string, locale: Locale): string {
  return formatter(locale, zone, { hour: '2-digit', minute: '2-digit' }).format(instant);
}

/** 12.07.2026 14:30 (no comma in any locale) */
export function formatDateTime(instant: Date, zone: string, locale: Locale): string {
  return `${formatDate(instant, zone, locale)} ${formatTime(instant, zone, locale)}`;
}
