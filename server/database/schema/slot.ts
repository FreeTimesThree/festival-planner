import { check, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { event } from './event'

// Note: `assignment` tables follow in task 03. The `uuidv7()` default needs PostgreSQL 18.
export const slot = pgTable('slot', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
}, t => [
  check('slot_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
  unique('slot_event_id_id_unique').on(t.eventId, t.id),
])
