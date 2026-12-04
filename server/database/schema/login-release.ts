import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { person } from './person';

// Log of manual login releases: who (actor) released whom (person) and when.
// A network release (clearing the per-IP counters) has no person, so person_id is NULL.
export const loginRelease = pgTable('login_release', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  actorId: uuid('actor_id').notNull().references(() => person.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').references(() => person.id, { onDelete: 'cascade' }),
  releasedAt: timestamp('released_at', { withTimezone: true }).notNull().default(sql`now()`),
}, t => [index('login_release_person_id_released_at_idx').on(t.personId, t.releasedAt)]);
