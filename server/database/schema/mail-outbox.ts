import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { MAIL_OUTBOX_STATUS, type MailOutboxStatus } from '#shared/domain/mail-outbox-status';
import { objectValues } from '#shared/types';
import { event } from './event';
import { person } from './person';

// Queued mails, worked off by the worker. Holds addresses and text until the retention purge deletes the row.
// `last_error` keeps the error class only, never the provider message.
export const mailOutbox = pgTable('mail_outbox', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  kind: text('kind').notNull(),
  toAddress: text('to_address').notNull(),
  subject: text('subject').notNull(),
  body: text('text').notNull(),
  priority: text('priority').notNull(),
  status: text('status').$type<MailOutboxStatus>().notNull().default(MAIL_OUTBOX_STATUS.QUEUED),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  provider: text('provider'),
  lastError: text('last_error'),
  eventId: uuid('event_id').references(() => event.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').references(() => person.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
}, t => [
  check('mail_outbox_status_valid', sql`${t.status} IN (${sql.join(objectValues(MAIL_OUTBOX_STATUS).map(v => sql.raw(`'${v}'`)), sql`, `)})`),
  check('mail_outbox_attempts_nonnegative', sql`${t.attempts} >= 0`),
  index('mail_outbox_status_next_attempt_at_idx').on(t.status, t.nextAttemptAt),
]);
