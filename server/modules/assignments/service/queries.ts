// Read-only helpers behind the public module exports (no business decisions).
import type { DbOrTx } from '../../../database';
import {
  countByPerson,
  countByShift,
  countForEvent,
  countForShiftId,
  countForStation,
  findConflictsForShiftTimeChange,
  listForPerson,
  listForShift,
  selectShiftMates,
} from '../outbound';

export type { PersonAssignmentRow, ShiftMateRow, ShiftAssignmentRow, ShiftTimeChangeConflict } from '../outbound';

export const countAssignmentsForEvent = (tx: DbOrTx, eventId: string) => countForEvent(tx, eventId);
export const countAssignmentsForStation = (tx: DbOrTx, stationId: string) => countForStation(tx, stationId);

/** Number of assignments of one shift. */
export const countAssignmentsForShift = (tx: DbOrTx, shiftId: string) => countForShiftId(tx, shiftId);

/** Assignment count per shift of the event (shifts without assignments are missing). */
export const countAssignmentsByShift = (tx: DbOrTx, eventId: string) => countByShift(tx, eventId);

/** Assignment count per person of the event (people without assignments are missing). */
export const countAssignmentsByPerson = (tx: DbOrTx, eventId: string) => countByPerson(tx, eventId);

export const listAssignmentsForShift = (tx: DbOrTx, eventId: string, shiftId: string) => listForShift(tx, eventId, shiftId);
export const listAssignmentsForPerson = (tx: DbOrTx, eventId: string, personId: string) => listForPerson(tx, eventId, personId);

/** Other shifts of signed-up helpers that a new time range of `shiftId` would overlap. */
export const listConflictsForShiftTimeChange = findConflictsForShiftTimeChange;

/**
 * The other people signed up for the given shifts (the caller passes only shifts the person holds): id and
 * name only, never the person themselves, no email. Grouped by shift, then name, then person id.
 */
export const listShiftMates = (tx: DbOrTx, eventId: string, personId: string, shiftIds: readonly string[]) =>
  selectShiftMates(tx, eventId, personId, shiftIds);
