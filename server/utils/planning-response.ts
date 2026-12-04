import type { Database } from '../database';
import { listShifts, ShiftNotFoundError } from '#modules/shifts';
import type { ShiftWithPhase } from '#modules/shifts';
import type { Station } from '#modules/stations';

/** What the screens need of a shift: station, times, capacity, fill count and derived phase. */
export function shiftResponse(row: ShiftWithPhase) {
  return {
    id: row.id,
    stationId: row.stationId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    capacity: row.capacity,
    count: row.assignmentCount,
    phase: row.phase,
  };
}

/** Reads one shift back with count and phase (after create or update), so every route answers the same DTO. */
export async function loadShiftResponse(db: Database, eventId: string, shiftId: string) {
  const row = (await listShifts(db, eventId)).find(s => s.id === shiftId);
  if (!row) {
    throw new ShiftNotFoundError(shiftId);
  }
  return shiftResponse(row);
}

/** What the screens need of a station. */
export function stationResponse(row: Station) {
  return { id: row.id, name: row.name, location: row.location, description: row.description };
}
