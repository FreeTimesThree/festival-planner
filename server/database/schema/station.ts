import { pgEnum, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { STATION_KIND } from '#shared/domain/station-kind'
import { objectValues } from '#shared/types'
import { event } from './event'

// Note: `assignment` tables follow in task 03. The `uuidv7()` default needs PostgreSQL 18.
export const stationKind = pgEnum('station_kind', objectValues(STATION_KIND))

export const station = pgTable('station', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  // may be the empty string for the floater station
  name: text('name').notNull(),
  location: text('location'),
  description: text('description'),
  kind: stationKind('kind').notNull().default(STATION_KIND.NORMAL),
}, t => [
  unique('station_event_id_id_unique').on(t.eventId, t.id),
  uniqueIndex('station_one_floater_per_event').on(t.eventId).where(sql`${t.kind} = 'floater'`),
])
