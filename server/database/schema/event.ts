import { check, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { DEFAULT_LOCALE, LOCALE, type Locale } from '#shared/domain/locale';
import { EVENT_STATUS } from '#shared/domain/event-status';
import type { SupportedZone } from '#shared/time/zones';
import { DEFAULT_ZONE } from '#shared/time/zones';
import { objectValues } from '#shared/types';
import { person } from './person';

// Note: `assignment` tables follow in task 03. The `uuidv7()` default needs PostgreSQL 18.
export const eventStatus = pgEnum('event_status', objectValues(EVENT_STATUS));

export const event = pgTable('event', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  ownerId: uuid('owner_id').notNull().references(() => person.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  timezone: text('timezone').$type<SupportedZone>().notNull().default(DEFAULT_ZONE),
  status: eventStatus('status').notNull().default(EVENT_STATUS.CONCEPT),
  // languages the owner supports for this event, and the one shown when a person has no preference
  locales: text('locales').array().notNull().default(sql`'{de,en}'`),
  defaultLocale: text('default_locale').$type<Locale>().notNull().default(DEFAULT_LOCALE),
}, t => [
  check('event_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
  check('event_locales_not_empty', sql`cardinality(${t.locales}) >= 1`),
  check('event_locales_supported', sql`${t.locales} <@ ARRAY[${sql.join(objectValues(LOCALE).map(l => sql`${sql.raw(`'${l}'`)}`), sql`, `)}]::text[]`),
  check('event_default_locale_in_locales', sql`${t.defaultLocale} = ANY(${t.locales})`),
]);
