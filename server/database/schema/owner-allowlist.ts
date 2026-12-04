import { check, pgTable, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const ownerAllowlist = pgTable('owner_allowlist', {
  email: text('email').primaryKey(),
}, t => [check('owner_allowlist_email_lowercase', sql`${t.email} = lower(${t.email})`)]);
