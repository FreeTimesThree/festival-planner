import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { person } from './person';

// Server-side login sessions (only the token hash is stored).
// Deliberately no IP, user agent or device label (privacy).
export const session = pgTable('session', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  personId: uuid('person_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`now()`),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().default(sql`now()`),
}, t => [index('session_person_id_idx').on(t.personId)]);
