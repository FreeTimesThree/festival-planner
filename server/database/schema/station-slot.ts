import { check, foreignKey, integer, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { slot } from './slot'
import { station } from './station'

// Note: `assignment` tables follow in task 03.
export const stationSlot = pgTable('station_slot', {
  eventId: uuid('event_id').notNull(),
  stationId: uuid('station_id').notNull(),
  slotId: uuid('slot_id').notNull(),
  required: integer('required').notNull(),
}, t => [
  primaryKey({ columns: [t.stationId, t.slotId] }),
  check('station_slot_required_positive', sql`${t.required} >= 1`),
  foreignKey({ columns: [t.eventId, t.stationId], foreignColumns: [station.eventId, station.id], name: 'station_slot_event_station_fk' }).onDelete('cascade'),
  foreignKey({ columns: [t.eventId, t.slotId], foreignColumns: [slot.eventId, slot.id], name: 'station_slot_event_slot_fk' }).onDelete('cascade'),
])
