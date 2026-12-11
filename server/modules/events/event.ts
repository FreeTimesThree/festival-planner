import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../../database';
import { event } from '../../database/schema';
import { ERROR_CODE, EVENT_STATUS } from '#shared/domain';
import { instantToLocal } from '#shared/time';

export type Event = typeof event.$inferSelect;

export class EventNotFoundError extends Error {
  readonly code = ERROR_CODE.EVENT_NOT_FOUND;

  constructor(readonly eventId: string) {
    super(`Event not found: ${eventId}`);
    this.name = 'EventNotFoundError';
  }
}

export class EventArchivedError extends Error {
  readonly code = ERROR_CODE.EVENT_ARCHIVED;

  constructor(readonly eventId: string) {
    super(`Event is archived and cannot be changed: ${eventId}`);
    this.name = 'EventArchivedError';
  }
}

export class EventStartInPastError extends Error {
  readonly code = ERROR_CODE.EVENT_START_IN_PAST;

  constructor() {
    super('The first day of the event lies in the past');
    this.name = 'EventStartInPastError';
  }
}

export class EventHasAssignmentsError extends Error {
  readonly code = ERROR_CODE.EVENT_HAS_ASSIGNMENTS;

  constructor(readonly count: number) {
    super(`Event still has ${count} assignment(s)`);
    this.name = 'EventHasAssignmentsError';
  }
}

/** True when the start falls on a day before `now`'s day, both read in the event's zone (the start day itself is allowed). */
export function isStartInPast(startsAt: Date, now: Date, zone: string): boolean {
  return instantToLocal(startsAt, zone).date < instantToLocal(now, zone).date;
}

export async function getEvent(tx: DbOrTx, eventId: string): Promise<Event> {
  const [row] = await tx.select().from(event).where(eq(event.id, eventId)).limit(1);
  if (!row) {
    throw new EventNotFoundError(eventId);
  }
  return row;
}

/** Loads and locks the event row, so concurrent changes of the same event run one after the other. */
export async function loadEventForUpdate(tx: DbOrTx, eventId: string): Promise<Event> {
  const [row] = await tx.select().from(event).where(eq(event.id, eventId)).limit(1).for('update');
  if (!row) {
    throw new EventNotFoundError(eventId);
  }
  return row;
}

/**
 * Loads the event row with a `FOR KEY SHARE` lock, held until the transaction ends. Shared with other readers of the
 * same kind, but it waits for (and is waited for by) the `FOR UPDATE` of `loadEventForUpdate`. A change that inserts
 * rows with a foreign key to the event (the assignment log) takes this lock anyway at its first insert; taking it first
 * keeps the lock order "event, then person" that `removeMember` uses, so the two cannot deadlock.
 */
export async function loadEventForKeyShare(tx: DbOrTx, eventId: string): Promise<Event> {
  const [row] = await tx.select().from(event).where(eq(event.id, eventId)).limit(1).for('key share');
  if (!row) {
    throw new EventNotFoundError(eventId);
  }
  return row;
}

export function assertEventWritable(event: Pick<Event, 'id' | 'status'>): void {
  if (event.status === EVENT_STATUS.ARCHIVED) {
    throw new EventArchivedError(event.id);
  }
}
