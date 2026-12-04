import { check, foreignKey, index, integer, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { event } from './event';
import { station } from './station';

// A shift is a station, a time range and a capacity. The `uuidv7()` default needs PostgreSQL 18.
// Shifts of one station may overlap. No range column yet: it comes with the exclusion constraint once `btree_gist` exists.
export const shift = pgTable('shift', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  stationId: uuid('station_id').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  capacity: integer('capacity').notNull(),
}, t => [
  check('shift_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
  check('shift_capacity_positive', sql`${t.capacity} >= 1`),
  unique('shift_event_id_id_unique').on(t.eventId, t.id),
  foreignKey({
    name: 'shift_event_id_station_id_fk',
    columns: [t.eventId, t.stationId],
    foreignColumns: [station.eventId, station.id],
  }).onDelete('cascade'),
  index('shift_event_id_station_id_idx').on(t.eventId, t.stationId),
  index('shift_event_id_starts_at_idx').on(t.eventId, t.startsAt),
]);
