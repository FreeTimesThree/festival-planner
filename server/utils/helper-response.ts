import type { Database } from '../database';
import { listAssignmentsForPerson, listShiftMates } from '#modules/assignments';
import { EVENT_STATUS } from '#shared/domain';
import { getEventForMember } from '#modules/events';
import { listShifts } from '#modules/shifts';
import { listStations } from '#modules/stations';
import { eventResponse } from './event-response';
import { shiftResponse, stationResponse } from './planning-response';

interface HelperMate { shiftId: string, personId: string, name: string | null }

/**
 * The helper's view of one event; the lists are read in one read-only snapshot.
 * Concept events show the event only. Mates carry id and name, never an email address.
 */
export async function helperPlanResponse(deps: { db: Database }, eventId: string, personId: string) {
  const row = await getEventForMember(deps, { eventId, personId });
  const event = eventResponse(row, row);
  if (row.status === EVENT_STATUS.CONCEPT) {
    return { event, stations: [], shifts: [], mine: [] as string[], mates: [] as HelperMate[] };
  }
  return deps.db.transaction(async (tx) => {
    // sequential: one transaction is one connection
    const stations = await listStations(tx, eventId);
    const shifts = await listShifts(tx, eventId);
    const assignments = await listAssignmentsForPerson(tx, eventId, personId);
    const mine = assignments.map(a => a.shiftId);
    const mates = (await listShiftMates(tx, eventId, personId, mine))
      .map(m => ({ shiftId: m.shiftId, personId: m.personId, name: m.name }));
    return { event, stations: stations.map(stationResponse), shifts: shifts.map(shiftResponse), mine, mates };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
