import { z } from 'zod';

export const stationInputSchema = z.object({
  name: z
    .string({ error: 'station.nameRequired' })
    .trim()
    .min(1, { error: 'station.nameRequired' })
    .max(100, { error: 'station.nameTooLong' }),
  location: z
    .string({ error: 'station.locationInvalid' })
    .trim()
    .max(200, { error: 'station.locationTooLong' })
    .optional()
    .transform(value => (value ? value : undefined)),
  description: z
    .string({ error: 'station.descriptionInvalid' })
    .trim()
    .max(2000, { error: 'station.descriptionTooLong' })
    .optional()
    .transform(value => (value ? value : undefined)),
});

export type StationInput = z.input<typeof stationInputSchema>;
export type StationOutput = z.output<typeof stationInputSchema>;
