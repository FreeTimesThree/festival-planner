// Read-only helpers behind the public module exports (no business decisions).
import type { DbOrTx } from '../../../database'
import type { OverlapConflict } from '../entities'
import { countForEvent, countForSlot, countForStation, countForStationSlotById, findConflictsForRange } from '../outbound'

export const countAssignmentsForSlot = (tx: DbOrTx, slotId: string) => countForSlot(tx, slotId)
export const countAssignmentsForEvent = (tx: DbOrTx, eventId: string) => countForEvent(tx, eventId)
export const countAssignmentsForStation = (tx: DbOrTx, stationId: string) => countForStation(tx, stationId)
export const countAssignmentsForStationSlot = (tx: DbOrTx, stationId: string, slotId: string) =>
  countForStationSlotById(tx, stationId, slotId)

export interface SlotTimeChangeConflict { personId: string, conflict: OverlapConflict }

export async function listConflictsForSlotTimeChange(
  tx: DbOrTx,
  eventId: string,
  slotId: string,
  newStartsAt: Date,
  newEndsAt: Date,
): Promise<SlotTimeChangeConflict[]> {
  const rows = await findConflictsForRange(tx, eventId, slotId, { startsAt: newStartsAt, endsAt: newEndsAt })
  return rows.map(r => ({
    personId: r.personId,
    conflict: {
      slotId: r.slotId,
      slotName: r.slotName,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      stationId: r.stationId,
      stationName: r.stationName,
    },
  }))
}
