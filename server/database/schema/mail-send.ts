import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { MAIL_SEND_OUTCOME, type MailSendOutcome } from '#shared/domain/mail-send-outcome';
import { objectValues } from '#shared/types';

// One row per provider attempt, used to count the send budgets per provider and window.
// Deliberately without address and text: this table is kept for days, not for the retention of the queue.
export const mailSend = pgTable('mail_send', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  provider: text('provider').notNull(),
  priority: text('priority').notNull(),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
  outcome: text('outcome').$type<MailSendOutcome>().notNull(),
}, t => [
  check('mail_send_outcome_valid', sql`${t.outcome} IN (${sql.join(objectValues(MAIL_SEND_OUTCOME).map(v => sql.raw(`'${v}'`)), sql`, `)})`),
  index('mail_send_provider_attempted_at_idx').on(t.provider, t.attemptedAt),
]);
