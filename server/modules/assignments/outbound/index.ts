import { and, asc, count, eq, gt, inArray, lt, ne } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { assignment, assignmentLog, membership, person, shift, station } from '../../../database/schema';
import { rangesOverlap, type TimeRange } from '#shared/time';

export type AssignmentRow = typeof assignment.$inferSelect;
export type AssignmentLogEntry = typeof assignmentLog.$inferInsert;
export type ShiftRow = typeof shift.$inferSelect;
export type MembershipRow = typeof membership.$inferSelect;

export interface OverlappingAssignment {
  assignmentId: string
  shiftId: string
  startsAt: Date
  endsAt: Date
  stationId: string
  stationName: string
}

/** Serializes all changes of one person: `SELECT id FROM person WHERE id = $1 FOR UPDATE`. */
export async function lockPerson(tx: DbOrTx, personId: string): Promise<void> {
  await tx.select({ id: person.id }).from(person).where(eq(person.id, personId)).for('update');
}

/**
 * Locks the given shift rows of the event `FOR NO KEY UPDATE` in ascending id order (deadlock-free) and
 * returns them in that order; unknown ids are missing. The mode conflicts with itself (sign-ups on one shift
 * serialize, so the count stays exact until commit) and with the `FOR UPDATE` of the shifts module, but not
 * with `FOR KEY SHARE` (the earlier read of `getShift`, and the FK check of the assignment insert).
 */
export async function lockShifts(tx: DbOrTx, eventId: string, shiftIds: readonly string[]): Promise<ShiftRow[]> {
  if (shiftIds.length === 0) {
    return [];
  }
  return tx.select().from(shift)
    .where(and(eq(shift.eventId, eventId), inArray(shift.id, [...new Set(shiftIds)])))
    .orderBy(asc(shift.id))
    .for('no key update');
}

export async function getMembership(tx: DbOrTx, eventId: string, personId: string): Promise<MembershipRow | null> {
  const [row] = await tx.select().from(membership)
    .where(and(eq(membership.eventId, eventId), eq(membership.personId, personId)));
  return row ?? null;
}

/** True when the person has a non-blank display name. */
export async function personHasName(tx: DbOrTx, personId: string): Promise<boolean> {
  const [row] = await tx.select({ name: person.name }).from(person).where(eq(person.id, personId));
  return (row?.name?.trim() ?? '') !== '';
}

export interface ShiftMateRow { shiftId: string, personId: string, name: string | null }

/** The people signed up for the given shifts of the event except `exceptPersonId`; only id and name, by name then id. */
export async function selectShiftMates(
  tx: DbOrTx,
  eventId: string,
  exceptPersonId: string,
  shiftIds: readonly string[],
): Promise<ShiftMateRow[]> {
  if (shiftIds.length === 0) {
    return [];
  }
  const rows = await tx.select({ shiftId: assignment.shiftId, personId: assignment.personId, name: person.name })
    .from(assignment)
    .innerJoin(person, eq(person.id, assignment.personId))
    .where(and(
      eq(assignment.eventId, eventId),
      inArray(assignment.shiftId, [...new Set(shiftIds)]),
      ne(assignment.personId, exceptPersonId),
    ));
  return rows
    .map(r => ({ shiftId: r.shiftId, personId: r.personId, name: r.name?.trim() ? r.name : null }))
    .sort((a, b) =>
      a.shiftId.localeCompare(b.shiftId)
      || (a.name ?? '').localeCompare(b.name ?? '')
      || a.personId.localeCompare(b.personId));
}

/**
 * Reads the shift of the event. With `lock: 'key share'` the row is read `FOR KEY SHARE`: it conflicts only
 * with the `FOR UPDATE` of `updateShift`/`deleteShift` (shifts module), so a time or capacity change and an
 * assignment change serialize, and a statement that waited re-reads the committed newest row (READ COMMITTED).
 * Key-share locks block neither each other nor the later `FOR NO KEY UPDATE` of `lockShifts`.
 */
export async function getShift(
  tx: DbOrTx,
  eventId: string,
  shiftId: string,
  options: { lock?: 'key share' } = {},
): Promise<ShiftRow | null> {
  const query = tx.select().from(shift).where(and(eq(shift.eventId, eventId), eq(shift.id, shiftId)));
  const [row] = options.lock ? await query.for(options.lock) : await query;
  return row ?? null;
}

export async function findAssignmentOfPersonInShift(
  tx: DbOrTx,
  eventId: string,
  personId: string,
  shiftId: string,
): Promise<AssignmentRow | null> {
  const [row] = await tx.select().from(assignment).where(and(
    eq(assignment.eventId, eventId),
    eq(assignment.personId, personId),
    eq(assignment.shiftId, shiftId),
  ));
  return row ?? null;
}

/**
 * The person's assignments whose shift overlaps the half-open range (touching ends do not overlap),
 * ordered by shift start.
 *
 * All shifts of the person in the event are read `FOR KEY SHARE` and filtered here, not in SQL: a time change
 * of one of them (shifts module, `FOR UPDATE`) then either waits for our commit and sees our new assignment in
 * its own conflict check, or we wait for it and filter its new times. A SQL time filter would skip (and not
 * lock) a shift that is just being moved into the range.
 */
export async function findOverlappingAssignments(
  tx: DbOrTx,
  eventId: string,
  personId: string,
  range: TimeRange,
  options: { excludeShiftId?: string } = {},
): Promise<OverlappingAssignment[]> {
  const rows = await tx
    .select({
      assignmentId: assignment.id,
      shiftId: shift.id,
      startsAt: shift.startsAt,
      endsAt: shift.endsAt,
      stationId: station.id,
      stationName: station.name,
    })
    .from(assignment)
    .innerJoin(shift, and(eq(shift.eventId, assignment.eventId), eq(shift.id, assignment.shiftId)))
    .innerJoin(station, and(eq(station.eventId, shift.eventId), eq(station.id, shift.stationId)))
    .where(and(
      eq(assignment.eventId, eventId),
      eq(assignment.personId, personId),
      options.excludeShiftId ? ne(assignment.shiftId, options.excludeShiftId) : undefined,
    ))
    .orderBy(asc(shift.id))
    .for('key share', { of: shift });
  return rows
    .filter(r => rangesOverlap(range, r))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.shiftId.localeCompare(b.shiftId));
}

export async function countForShift(tx: DbOrTx, eventId: string, shiftId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment)
    .where(and(eq(assignment.eventId, eventId), eq(assignment.shiftId, shiftId)));
  return row?.n ?? 0;
}

export async function insertAssignment(
  tx: DbOrTx,
  values: Pick<typeof assignment.$inferInsert, 'eventId' | 'shiftId' | 'personId'>,
): Promise<AssignmentRow> {
  const [row] = await tx.insert(assignment).values(values).returning();
  if (!row) {
    throw new Error('insertAssignment returned no row');
  }
  return row;
}

export async function updateAssignmentShift(
  tx: DbOrTx,
  eventId: string,
  assignmentId: string,
  shiftId: string,
): Promise<AssignmentRow | null> {
  const [row] = await tx.update(assignment).set({ shiftId })
    .where(and(eq(assignment.eventId, eventId), eq(assignment.id, assignmentId)))
    .returning();
  return row ?? null;
}

/** Returns true when a row was deleted. */
export async function deleteAssignment(tx: DbOrTx, eventId: string, assignmentId: string): Promise<boolean> {
  const rows = await tx.delete(assignment)
    .where(and(eq(assignment.eventId, eventId), eq(assignment.id, assignmentId)))
    .returning({ id: assignment.id });
  return rows.length > 0;
}

export async function insertLog(tx: DbOrTx, entry: AssignmentLogEntry): Promise<typeof assignmentLog.$inferSelect> {
  const [row] = await tx.insert(assignmentLog).values(entry).returning();
  if (!row) {
    throw new Error('insertLog returned no row');
  }
  return row;
}

/** All assignments of one person in the event, ascending shift id. */
export async function selectForPerson(tx: DbOrTx, eventId: string, personId: string): Promise<AssignmentRow[]> {
  return tx.select().from(assignment)
    .where(and(eq(assignment.eventId, eventId), eq(assignment.personId, personId)))
    .orderBy(asc(assignment.shiftId));
}

/** Assignment count per person of the event, one grouped query (people without assignments are missing). */
export async function countByPerson(tx: DbOrTx, eventId: string): Promise<Map<string, number>> {
  const rows = await tx.select({ personId: assignment.personId, n: count() })
    .from(assignment)
    .where(eq(assignment.eventId, eventId))
    .groupBy(assignment.personId);
  return new Map(rows.map(r => [r.personId, r.n]));
}

export async function countForEvent(tx: DbOrTx, eventId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(eq(assignment.eventId, eventId));
  return row?.n ?? 0;
}

export async function countForStation(tx: DbOrTx, stationId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment)
    .innerJoin(shift, and(eq(shift.eventId, assignment.eventId), eq(shift.id, assignment.shiftId)))
    .where(eq(shift.stationId, stationId));
  return row?.n ?? 0;
}

/** Assignment count per shift of the event (shifts without assignments are missing). */
export async function countByShift(tx: DbOrTx, eventId: string): Promise<Map<string, number>> {
  const rows = await tx.select({ shiftId: assignment.shiftId, n: count() })
    .from(assignment)
    .where(eq(assignment.eventId, eventId))
    .groupBy(assignment.shiftId);
  return new Map(rows.map(r => [r.shiftId, r.n]));
}

export interface ShiftAssignmentRow { assignmentId: string, personId: string, createdAt: Date }

/** The assignments of one shift, oldest first. */
export async function listForShift(tx: DbOrTx, eventId: string, shiftId: string): Promise<ShiftAssignmentRow[]> {
  return tx.select({ assignmentId: assignment.id, personId: assignment.personId, createdAt: assignment.createdAt })
    .from(assignment)
    .where(and(eq(assignment.eventId, eventId), eq(assignment.shiftId, shiftId)))
    .orderBy(asc(assignment.createdAt), asc(assignment.id));
}

export interface PersonAssignmentRow {
  assignmentId: string
  shiftId: string
  stationId: string
  stationName: string
  startsAt: Date
  endsAt: Date
  createdAt: Date
}

/** The assignments of one person in an event with shift times and station, ordered by shift start. */
export async function listForPerson(tx: DbOrTx, eventId: string, personId: string): Promise<PersonAssignmentRow[]> {
  return tx.select({
    assignmentId: assignment.id,
    shiftId: shift.id,
    stationId: station.id,
    stationName: station.name,
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
    createdAt: assignment.createdAt,
  })
    .from(assignment)
    .innerJoin(shift, and(eq(shift.eventId, assignment.eventId), eq(shift.id, assignment.shiftId)))
    .innerJoin(station, and(eq(station.eventId, shift.eventId), eq(station.id, shift.stationId)))
    .where(and(eq(assignment.eventId, eventId), eq(assignment.personId, personId)))
    .orderBy(asc(shift.startsAt), asc(shift.id));
}

/** Another shift of a helper who is signed up for the changed shift. */
export interface ShiftTimeChangeConflict {
  personId: string
  conflict: { shiftId: string, stationId: string, stationName: string, startsAt: Date, endsAt: Date }
}

/**
 * Other shifts of helpers signed up for `shiftId` that would overlap the new time range
 * (half-open ranges: touching shifts do not overlap).
 */
export async function findConflictsForShiftTimeChange(
  tx: DbOrTx,
  eventId: string,
  shiftId: string,
  newStartsAt: Date,
  newEndsAt: Date,
): Promise<ShiftTimeChangeConflict[]> {
  const people = tx.select({ personId: assignment.personId }).from(assignment).where(eq(assignment.shiftId, shiftId));
  const rows = await tx.select({
    personId: assignment.personId,
    shiftId: shift.id,
    stationId: shift.stationId,
    stationName: station.name,
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
  })
    .from(assignment)
    .innerJoin(shift, eq(shift.id, assignment.shiftId))
    .innerJoin(station, eq(station.id, shift.stationId))
    .where(and(
      eq(assignment.eventId, eventId),
      ne(assignment.shiftId, shiftId),
      inArray(assignment.personId, people),
      lt(shift.startsAt, newEndsAt),
      gt(shift.endsAt, newStartsAt),
    ));
  return rows.map(r => ({
    personId: r.personId,
    conflict: { shiftId: r.shiftId, stationId: r.stationId, stationName: r.stationName, startsAt: r.startsAt, endsAt: r.endsAt },
  }));
}

/** Number of assignments of a shift, by shift id alone (the id is unique across events). */
export async function countForShiftId(tx: DbOrTx, shiftId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(assignment).where(eq(assignment.shiftId, shiftId));
  return row?.n ?? 0;
}
