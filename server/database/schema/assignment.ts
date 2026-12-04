import { foreignKey, index, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { person } from './person';
import { shift } from './shift';

// The station comes from the shift. No range column for overlap checks yet:
// it comes with the exclusion constraint once `btree_gist` exists.
export const assignment = pgTable('assignment', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull(),
  shiftId: uuid('shift_id').notNull(),
  personId: uuid('person_id').notNull().references(() => person.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('assignment_person_id_shift_id_unique').on(t.personId, t.shiftId),
  foreignKey({
    name: 'assignment_event_id_shift_id_fk',
    columns: [t.eventId, t.shiftId],
    foreignColumns: [shift.eventId, shift.id],
  }).onDelete('cascade'),
  index('assignment_event_id_shift_id_idx').on(t.eventId, t.shiftId),
  index('assignment_event_id_person_id_idx').on(t.eventId, t.personId),
]);
