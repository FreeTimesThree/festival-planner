import { foreignKey, index, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { person } from './person'
import { slot } from './slot'
import { station } from './station'

// Deliberately no foreign key to `station_slot`: the floater station has no `station_slot` rows.
// For normal stations the service checks that the station is offered in the slot.
// No range column for overlap checks yet: it comes with the exclusion constraint once `btree_gist` exists.
export const assignment = pgTable('assignment', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  eventId: uuid('event_id').notNull(),
  slotId: uuid('slot_id').notNull(),
  personId: uuid('person_id').notNull().references(() => person.id, { onDelete: 'restrict' }),
  stationId: uuid('station_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('assignment_person_id_slot_id_unique').on(t.personId, t.slotId),
  foreignKey({
    name: 'assignment_event_id_slot_id_fk',
    columns: [t.eventId, t.slotId],
    foreignColumns: [slot.eventId, slot.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'assignment_event_id_station_id_fk',
    columns: [t.eventId, t.stationId],
    foreignColumns: [station.eventId, station.id],
  }).onDelete('cascade'),
  index('assignment_event_id_slot_id_station_id_idx').on(t.eventId, t.slotId, t.stationId),
  index('assignment_event_id_person_id_idx').on(t.eventId, t.personId),
])
