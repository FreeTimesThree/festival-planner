import { check, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { INVITATION_STATE, type InvitationState } from '#shared/domain/invitation-state';
import { objectValues } from '#shared/types';
import { event } from './event';
import { mailOutbox } from './mail-outbox';
import { person } from './person';

// One invitation per event and person, kept apart from the membership so that removing and re-adding
// a person does not invite them again. Outbox rows are deleted after retention, so the state lives here.
export const eventInvitation = pgTable('event_invitation', {
  eventId: uuid('event_id').notNull().references(() => event.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').notNull().references(() => person.id, { onDelete: 'restrict' }),
  invitedAt: timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
  state: text('state').$type<InvitationState>().notNull(),
  outboxId: uuid('outbox_id').references(() => mailOutbox.id, { onDelete: 'set null' }),
}, t => [
  primaryKey({ columns: [t.eventId, t.personId] }),
  check('event_invitation_state_valid', sql`${t.state} IN (${sql.join(objectValues(INVITATION_STATE).map(v => sql.raw(`'${v}'`)), sql`, `)})`),
]);
