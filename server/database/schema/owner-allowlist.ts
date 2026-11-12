import { pgTable, text } from 'drizzle-orm/pg-core'

export const ownerAllowlist = pgTable('owner_allowlist', {
  email: text('email').primaryKey(),
})
