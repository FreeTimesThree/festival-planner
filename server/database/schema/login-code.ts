import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// One-time login codes sent by email. Only an HMAC hash of the code is stored, never the code itself.
// The address is deliberately not a foreign key: the person may not exist yet.
export const loginCode = pgTable('login_code', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  address: text('address').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`now()`),
}, t => [
  unique('login_code_address_code_hash_unique').on(t.address, t.codeHash),
  index('login_code_address_created_at_idx').on(t.address, t.createdAt),
  check('login_code_address_lowercase', sql`${t.address} = lower(${t.address})`),
  check('login_code_attempts_nonnegative', sql`${t.attempts} >= 0`),
]);
