import { and, asc, eq } from 'drizzle-orm'
import type { Database, DbOrTx } from '../../database'
import { slot } from '../../database/schema'
import { assertEventWritable, getEvent } from '#modules/events'
import {
  countAssignmentsForSlot,
  listConflictsForSlotTimeChange,
  SlotNotFoundError,
} from '#modules/assignments'
import { parseOrThrow } from '#shared/errors'
import { slotInputSchema } from '#shared/schemas'
import { derivePhase } from '#shared/time'
import type { Phase } from '#shared/time'
import { SlotChangeConflictError, SlotHasAssignmentsError } from './errors'

export type Slot = typeof slot.$inferSelect
export type SlotWithPhase = Slot & { phase: Phase }

interface Deps { db: Database }
type DateInput = Date | string

const toIso = (value: DateInput) => (value instanceof Date ? value.toISOString() : value)

async function assertWritableEvent(tx: DbOrTx, eventId: string) {
  assertEventWritable(await getEvent(tx, eventId))
}

/** Loads the slot of this event; the row lock also blocks assignment inserts (FK key-share) until commit. */
async function loadSlotForUpdate(tx: DbOrTx, eventId: string, slotId: string): Promise<Slot> {
  const [row] = await tx.select().from(slot)
    .where(and(eq(slot.eventId, eventId), eq(slot.id, slotId)))
    .limit(1)
    .for('update')
  if (!row) {
    throw new SlotNotFoundError(slotId)
  }
  return row
}

export async function createSlot(
  deps: Deps,
  input: { eventId: string, name: string, startsAt: DateInput, endsAt: DateInput },
): Promise<Slot> {
  const data = parseOrThrow(slotInputSchema, {
    name: input.name,
    startsAt: toIso(input.startsAt),
    endsAt: toIso(input.endsAt),
  })
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const [row] = await tx.insert(slot).values({
      eventId: input.eventId,
      name: data.name,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
    }).returning()
    return row!
  })
}

export async function updateSlot(
  deps: Deps,
  input: { eventId: string, slotId: string, name?: string, startsAt?: DateInput, endsAt?: DateInput },
): Promise<Slot> {
  return deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const current = await loadSlotForUpdate(tx, input.eventId, input.slotId)
    // merge with the stored row so a partial time change is validated as a whole range
    const data = parseOrThrow(slotInputSchema, {
      name: input.name ?? current.name,
      startsAt: input.startsAt !== undefined ? toIso(input.startsAt) : current.startsAt.toISOString(),
      endsAt: input.endsAt !== undefined ? toIso(input.endsAt) : current.endsAt.toISOString(),
    })
    const timeChanged = data.startsAt.getTime() !== current.startsAt.getTime()
      || data.endsAt.getTime() !== current.endsAt.getTime()
    if (timeChanged) {
      const conflicts = await listConflictsForSlotTimeChange(tx, input.eventId, current.id, data.startsAt, data.endsAt)
      if (conflicts.length > 0) {
        throw new SlotChangeConflictError(conflicts)
      }
    }
    if (data.name === current.name && !timeChanged) {
      return current
    }
    const [row] = await tx.update(slot)
      .set({ name: data.name, startsAt: data.startsAt, endsAt: data.endsAt })
      .where(eq(slot.id, current.id))
      .returning()
    return row!
  })
}

export async function deleteSlot(deps: Deps, input: { eventId: string, slotId: string }): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await assertWritableEvent(tx, input.eventId)
    const current = await loadSlotForUpdate(tx, input.eventId, input.slotId)
    const count = await countAssignmentsForSlot(tx, current.id)
    if (count > 0) {
      throw new SlotHasAssignmentsError(count)
    }
    await tx.delete(slot).where(eq(slot.id, current.id))
  })
}

export async function listSlotsWithPhase(db: DbOrTx, eventId: string): Promise<SlotWithPhase[]> {
  const ev = await getEvent(db, eventId)
  const rows = await db.select().from(slot).where(eq(slot.eventId, eventId)).orderBy(asc(slot.startsAt), asc(slot.id))
  return rows.map(row => ({ ...row, phase: derivePhase(row, ev) }))
}
