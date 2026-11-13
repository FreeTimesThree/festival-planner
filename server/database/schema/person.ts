import { check, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import type { Locale } from '../../../shared/domain/locale'

// Note: `assignment` tables follow in task 03. The `uuidv7()` default needs PostgreSQL 18.
export const person = pgTable('person', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  email: text('email').notNull().unique(),
  name: text('name'),
  // Preferred UI language; plain text without constraint (new languages need no migration).
  locale: text('locale').$type<Locale>(),
}, t => [check('person_email_lowercase', sql`${t.email} = lower(${t.email})`)])
