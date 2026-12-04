import { and, count, eq } from 'drizzle-orm';
import type { Database, DbOrTx } from '../../database';
import { assignment, shift, station } from '../../database/schema';
import { assertEventWritable, getEvent } from '#modules/events';
import { parseOrThrow } from '#shared/errors';
import { stationInputSchema } from '#shared/schemas';
import { StationHasAssignmentsError, StationNotFoundError } from './errors';

export type Station = typeof station.$inferSelect;

interface Deps { db: Database }

async function assertWritableEvent(tx: DbOrTx, eventId: string) {
  assertEventWritable(await getEvent(tx, eventId));
}

/** Loads the station of this event; `lock` takes a row lock on it. */
async function loadStation(tx: DbOrTx, eventId: string, stationId: string, lock = false): Promise<Station> {
  const query = tx.select().from(station).where(and(eq(station.eventId, eventId), eq(station.id, stationId))).limit(1);
  const [row] = lock ? await query.for('update') : await query;
  if (!row) {
    throw new StationNotFoundError(stationId);
  }
  return row;
}

export async function createStation(deps: Deps, input: { eventId: string, name: string, location?: string, description?: string }): Promise<Station> {
  const data = parseOrThrow(stationInputSchema, { name: input.name, location: input.location, description: input.description });
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    const [row] = await tx.insert(station).values({
      eventId: input.eventId,
      name: data.name,
      location: data.location ?? null,
      description: data.description ?? null,
    }).returning();
    return row!;
  });
}

export async function updateStation(
  deps: Deps,
  input: { eventId: string, stationId: string, name?: string, location?: string, description?: string },
): Promise<Station> {
  const hasName = input.name !== undefined;
  const hasLocation = input.location !== undefined;
  const hasDescription = input.description !== undefined;
  const data = parseOrThrow(stationInputSchema.partial(), { name: input.name, location: input.location, description: input.description });
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    const current = await loadStation(tx, input.eventId, input.stationId, true);
    const set: Partial<typeof station.$inferInsert> = {};
    if (hasName) {
      set.name = data.name!;
    }
    // an empty location or description clears it
    if (hasLocation) {
      set.location = data.location ?? null;
    }
    if (hasDescription) {
      set.description = data.description ?? null;
    }
    if (Object.keys(set).length === 0) {
      return current;
    }
    const [row] = await tx.update(station).set(set).where(eq(station.id, current.id)).returning();
    return row!;
  });
}

/** Refused while any shift of the station has assignments; otherwise deletes the station with its shifts (cascade). */
export async function deleteStation(deps: Deps, input: { eventId: string, stationId: string }): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId);
    const current = await loadStation(tx, input.eventId, input.stationId, true);
    // lock the shift rows: a concurrent sign-up takes a key-share lock on its shift, so it cannot slip in after the count
    await tx.select({ id: shift.id }).from(shift)
      .where(and(eq(shift.eventId, current.eventId), eq(shift.stationId, current.id)))
      .orderBy(shift.id)
      .for('update');
    const [row] = await tx.select({ n: count() }).from(assignment)
      .innerJoin(shift, and(eq(shift.eventId, assignment.eventId), eq(shift.id, assignment.shiftId)))
      .where(and(eq(shift.eventId, current.eventId), eq(shift.stationId, current.id)));
    const n = row?.n ?? 0;
    if (n > 0) {
      throw new StationHasAssignmentsError(n);
    }
    await tx.delete(station).where(eq(station.id, current.id));
  });
}

export async function listStations(db: DbOrTx, eventId: string): Promise<Station[]> {
  return db.select().from(station).where(eq(station.eventId, eventId)).orderBy(station.name, station.id);
}
