import { boolean, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { event } from './event';
import { person } from './person';

export const membership = pgTable('membership', {
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').notNull().references(() => person.id, { onDelete: 'restrict' }),
  isManager: boolean('is_manager').notNull().default(false),
  isOwner: boolean('is_owner').notNull().default(false),
}, t => [primaryKey({ columns: [t.eventId, t.personId] })]);
