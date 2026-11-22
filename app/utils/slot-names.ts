import { LOCALE, type Locale } from '#shared/domain/locale'

/** 09:30 -> 9.30, 24:00 -> 24.00 (24 h, no AM/PM, no leading zero on the hour) */
function shortTime(time: string): string {
  const [h, m] = time.split(':')
  return `${Number(h)}.${m}`
}

/** 2026-07-12 -> de: 12.07.2026, en: 12/07/2026 (same layout as `formatDate`) */
function localDate(date: string, locale: Locale): string {
  const [y, m, d] = date.split('-')
  return locale === LOCALE.DE ? `${d}.${m}.${y}` : `${d}/${m}/${y}`
}

/** `<date> 9.00-13.30` */
export function defaultSlotName(date: string, startTime: string, endTime: string, locale: Locale): string {
  return `${localDate(date, locale)} ${shortTime(startTime)}-${shortTime(endTime)}`
}

export interface CopySlotNameInput {
  sourceName: string
  /** The default name of the source slot (computed from its own date and times). */
  sourceDefaultName: string
  targetDate: string
  startTime: string
  endTime: string
  locale: Locale
}

/** A source that still carries its default name gets the default name of the new day; a renamed one keeps its name. */
export function copySlotName(input: CopySlotNameInput): string {
  if (input.sourceName === input.sourceDefaultName) {
    return defaultSlotName(input.targetDate, input.startTime, input.endTime, input.locale)
  }
  return input.sourceName
}
