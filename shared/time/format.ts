function formatter(zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('de-DE', { timeZone: zone, hourCycle: 'h23', ...options })
}

/** 12.07.2026 */
export function formatDate(instant: Date, zone: string): string {
  return formatter(zone, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(instant)
}

/** 14:30 (24 h) */
export function formatTime(instant: Date, zone: string): string {
  return formatter(zone, { hour: '2-digit', minute: '2-digit' }).format(instant)
}

/** 12.07.2026 14:30 */
export function formatDateTime(instant: Date, zone: string): string {
  return `${formatDate(instant, zone)} ${formatTime(instant, zone)}`
}
