import { z } from 'zod';
import { DEFAULT_ZONE, ZONES } from '#shared/time';

/** Curated zones only (no lookup in `Intl.supportedValuesOf`); missing input yields the default zone. */
export const timezoneSchema = z.enum(ZONES).default(DEFAULT_ZONE);

export type TimezoneInput = z.input<typeof timezoneSchema>;
export type TimezoneOutput = z.output<typeof timezoneSchema>;
