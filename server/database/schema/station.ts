import { pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { event } from './event';

// The `uuidv7()` default needs PostgreSQL 18. Every station is ordinary; there is no special kind.
export const station = pgTable('station', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  location: text('location'),
  description: text('description'),
}, t => [
  unique('station_event_id_id_unique').on(t.eventId, t.id),
]);
