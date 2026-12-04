import { and, asc, eq } from 'drizzle-orm';
import type { Database, DbOrTx } from '../../database';
import { shift, station } from '../../database/schema';
import {
  countAssignmentsByShift,
  countAssignmentsForShift,
  listConflictsForShiftTimeChange,
} from '#modules/assignments';
import { assertEventWritable, getEvent } from '#modules/events';
import { parseOrThrow } from '#shared/errors';
import { shiftInputSchema } from '#shared/schemas';
import { derivePhase } from '#shared/time';
import type { Phase } from '#shared/time';
import {
  ShiftCapacityBelowAssignmentsError,
  ShiftChangeConflictError,
  ShiftHasAssignmentsError,
  ShiftNotFoundError,
  ShiftStationNotFoundError,
} from './errors';

export type Shift = typeof shift.$inferSelect;
export type ShiftWithPhase = Shift & { assignmentCount: number, phase: Phase };

interface Deps { db: Database }
type DateInput = Date | string;

const toIso = (value: DateInput) => (value instanceof Date ? value.toISOString() : value);

async function assertWritableEvent(tx: DbOrTx, eventId: string) {
  assertEventWritable(await getEvent(tx, eventId));
}

/** Loads the shift of this event; the row lock also blocks assignment inserts (FK key-share) until commit. */
async function loadShiftForUpdate(tx: DbOrTx, eventId: string, shiftId: string): Promise<Shift> {
  const [row] = await tx.select().from(shift)
    .where(and(eq(shift.eventId, eventId), eq(shift.id, shiftId)))
    .limit(1)
    .for('update');
  if (!row) {
    throw new ShiftNotFoundError(shiftId);
  }
  return row;
}

export async function createShift(
  deps: Deps,
  input: { eventId: string, stationId: string, startsAt: DateInput, endsAt: DateInput, capacity: number },
): Promise<Shift> {
  const data = parseOrThrow(shiftInputSchema, {
    stationId: input.stationId,
    startsAt: toIso(input.startsAt),
    endsAt: toIso(input.endsAt),
    capacity: input.capacity,
  });
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    // Direct lookup (not via the stations module); the composite FK would also refuse a foreign station.
    const [owned] = await tx.select({ id: station.id }).from(station)
      .where(and(eq(station.eventId, input.eventId), eq(station.id, data.stationId)))
      .limit(1);
    if (!owned) {
      throw new ShiftStationNotFoundError(data.stationId);
    }
    const [row] = await tx.insert(shift).values({
      eventId: input.eventId,
      stationId: data.stationId,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      capacity: data.capacity,
    }).returning();
    return row!;
  });
}

/** Changes times and capacity; the station of a shift is fixed. */
export async function updateShift(
  deps: Deps,
  input: { eventId: string, shiftId: string, startsAt?: DateInput, endsAt?: DateInput, capacity?: number },
): Promise<Shift> {
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    const current = await loadShiftForUpdate(tx, input.eventId, input.shiftId);
    // merge with the stored row so a partial time change is validated as a whole range
    const data = parseOrThrow(shiftInputSchema, {
      stationId: current.stationId,
      startsAt: input.startsAt !== undefined ? toIso(input.startsAt) : current.startsAt.toISOString(),
      endsAt: input.endsAt !== undefined ? toIso(input.endsAt) : current.endsAt.toISOString(),
      capacity: input.capacity ?? current.capacity,
    });
    const timeChanged = data.startsAt.getTime() !== current.startsAt.getTime()
      || data.endsAt.getTime() !== current.endsAt.getTime();
    if (timeChanged) {
      const conflicts = await listConflictsForShiftTimeChange(tx, input.eventId, current.id, data.startsAt, data.endsAt);
      if (conflicts.length > 0) {
        throw new ShiftChangeConflictError(conflicts);
      }
    }
    if (data.capacity < current.capacity) {
      // the row lock blocks concurrent sign-ups, so this count stays valid until commit
      const count = await countAssignmentsForShift(tx, current.id);
      if (data.capacity < count) {
        throw new ShiftCapacityBelowAssignmentsError(count, data.capacity);
      }
    }
    if (data.capacity === current.capacity && !timeChanged) {
      return current;
    }
    const [row] = await tx.update(shift)
      .set({ startsAt: data.startsAt, endsAt: data.endsAt, capacity: data.capacity })
      .where(eq(shift.id, current.id))
      .returning();
    return row!;
  });
}

export async function deleteShift(deps: Deps, input: { eventId: string, shiftId: string }): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    const current = await loadShiftForUpdate(tx, input.eventId, input.shiftId);
    const count = await countAssignmentsForShift(tx, current.id);
    if (count > 0) {
      throw new ShiftHasAssignmentsError(count);
    }
    await tx.delete(shift).where(eq(shift.id, current.id));
  });
}

/** All shifts of the event with assignment count and derived phase, sorted by start, then station. */
export async function listShifts(db: DbOrTx, eventId: string): Promise<ShiftWithPhase[]> {
  const ev = await getEvent(db, eventId);
  const rows = await db.select().from(shift).where(eq(shift.eventId, eventId))
    .orderBy(asc(shift.startsAt), asc(shift.stationId), asc(shift.id));
  const counts = await countAssignmentsByShift(db, eventId);
  return rows.map(row => ({ ...row, assignmentCount: counts.get(row.id) ?? 0, phase: derivePhase(row, ev) }));
}
