import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../../database'
import { event } from '../../database/schema'
import { EVENT_STATUS } from '#shared/domain'

export type Event = typeof event.$inferSelect

export class EventNotFoundError extends Error {
  readonly code = 'event_not_found'

  constructor(readonly eventId: string) {
    super(`Event not found: ${eventId}`)
    this.name = 'EventNotFoundError'
  }
}

export class EventArchivedError extends Error {
  readonly code = 'event_archived'

  constructor(readonly eventId: string) {
    super(`Event is archived and cannot be changed: ${eventId}`)
    this.name = 'EventArchivedError'
  }
}

export class EventHasAssignmentsError extends Error {
  readonly code = 'event_has_assignments'

  constructor(readonly count: number) {
    super(`Event still has ${count} assignment(s)`)
    this.name = 'EventHasAssignmentsError'
  }
}

export async function getEvent(tx: DbOrTx, eventId: string): Promise<Event> {
  const [row] = await tx.select().from(event).where(eq(event.id, eventId)).limit(1)
  if (!row) {
    throw new EventNotFoundError(eventId)
  }
  return row
}

export function assertEventWritable(event: Pick<Event, 'id' | 'status'>): void {
  if (event.status === EVENT_STATUS.ARCHIVED) {
    throw new EventArchivedError(event.id)
  }
}
