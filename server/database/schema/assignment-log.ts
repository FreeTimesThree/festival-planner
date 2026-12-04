import { index, pgEnum, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ASSIGNMENT_ACTION } from '#shared/domain/assignment-action';
import { objectValues } from '#shared/types';
import { event } from './event';

export const assignmentAction = pgEnum('assignment_action', objectValues(ASSIGNMENT_ACTION));

export const assignmentLog = pgTable('assignment_log', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  // shift_id, previous_shift_id, person_id, station_id, previous_station_id and author_id are historical
  // references without foreign keys: shifts and stations can be deleted later, the history must stay.
  shiftId: uuid('shift_id').notNull(),
  // the shift before a move, null otherwise
  previousShiftId: uuid('previous_shift_id'),
  personId: uuid('person_id').notNull(),
  // the station after the action, null for a withdrawal
  stationId: uuid('station_id'),
  previousStationId: uuid('previous_station_id'),
  action: assignmentAction('action').notNull(),
  authorId: uuid('author_id').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('assignment_log_event_id_shift_id_idx').on(t.eventId, t.shiftId),
  index('assignment_log_event_id_person_id_idx').on(t.eventId, t.personId),
]);
