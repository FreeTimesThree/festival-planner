import { z } from 'zod';
import { EVENT_STATUS, isInstantInRange, LOCALE } from '#shared/domain';

const eventLocaleSchema = z.enum(LOCALE, { error: 'event.localeUnsupported' });

const isoDateTime = z.iso
  .datetime({ offset: true, error: 'event.dateTimeInvalid' })
  .transform(value => new Date(value))
  .refine(isInstantInRange, { error: 'event.dateTimeInvalid' });

/** Language list: at least one supported language, no duplicates (order kept). */
export const eventLocalesSchema = z
  .array(z.string({ error: 'event.localeUnsupported' }), { error: 'event.localesRequired' })
  .min(1, { error: 'event.localesRequired' })
  .pipe(z.array(eventLocaleSchema, { error: 'event.localeUnsupported' }))
  .transform(list => [...new Set(list)]);

export const eventInputSchema = z
  .object({
    name: z
      .string({ error: 'event.nameRequired' })
      .trim()
      .min(1, { error: 'event.nameRequired' })
      .max(100, { error: 'event.nameTooLong' }),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    locales: eventLocalesSchema,
    defaultLocale: z.enum(LOCALE, { error: 'event.defaultLocaleInvalid' }),
  })
  .refine(event => event.endsAt.getTime() > event.startsAt.getTime(), {
    error: 'event.endBeforeStart',
    path: ['endsAt'],
    when: payload => payload.issues.length === 0,
  })
  .refine(event => event.locales.includes(event.defaultLocale), {
    error: 'event.defaultLocaleNotInLocales',
    path: ['defaultLocale'],
    when: payload => payload.issues.length === 0,
  });

export type EventInput = z.input<typeof eventInputSchema>;
export type EventOutput = z.output<typeof eventInputSchema>;

/** Statuses an owner can set directly; archiving is a separate action. */
export const eventStatusInputSchema = z.enum(
  [EVENT_STATUS.CONCEPT, EVENT_STATUS.ONGOING],
  { error: 'event.statusInvalid' },
);
