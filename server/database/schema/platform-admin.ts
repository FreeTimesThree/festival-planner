import { check, pgTable, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Platform administrators, identified by (lower-case) email.
export const platformAdmin = pgTable('platform_admin', {
  email: text('email').primaryKey(),
}, t => [check('platform_admin_email_lowercase', sql`${t.email} = lower(${t.email})`)]);
