import type { SlotWithPhase } from '#modules/slots'
import type { SlotStationRow, Station } from '#modules/stations'

/** What the screens need of a shift. */
export function slotResponse(row: SlotWithPhase | (Omit<SlotWithPhase, 'phase'> & { phase?: SlotWithPhase['phase'] })) {
  return {
    id: row.id,
    name: row.name,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    ...(row.phase ? { phase: row.phase } : {}),
  }
}

/** What the screens need of a station (the floater has an empty name; the label comes from i18n). */
export function stationResponse(row: Station) {
  return { id: row.id, name: row.name, kind: row.kind, location: row.location, description: row.description }
}

/** A station inside a shift: staffing number (null for the floater) and the number of sign-ups, no names. */
export function slotStationResponse(row: SlotStationRow) {
  return { ...stationResponse(row.station), required: row.required, assignmentCount: row.assignmentCount }
}
