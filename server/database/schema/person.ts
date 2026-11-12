import { pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

// Note: `assignment` tables follow in task 03. The `uuidv7()` default needs PostgreSQL 18.
export const person = pgTable('person', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  email: text('email').notNull().unique(),
  name: text('name'),
})
