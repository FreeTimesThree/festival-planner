import { z } from 'zod';
import { isInstantInRange } from '#shared/domain';

const isoDateTime = z.iso
  .datetime({ offset: true, error: 'shift.dateTimeInvalid' })
  .transform(value => new Date(value))
  .refine(isInstantInRange, { error: 'shift.dateTimeInvalid' });

export const shiftInputSchema = z
  .object({
    stationId: z.uuid({ error: 'shift.stationIdInvalid' }),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    capacity: z
      .number({ error: 'shift.capacityInvalid' })
      .int({ error: 'shift.capacityInvalid' })
      .min(1, { error: 'shift.capacityTooLow' })
      .max(1000, { error: 'shift.capacityTooHigh' }),
  })
  .refine(shift => shift.endsAt.getTime() > shift.startsAt.getTime(), {
    error: 'shift.endBeforeStart',
    path: ['endsAt'],
    // Only compare when both dates parsed; otherwise the field issues are reported alone.
    when: payload => payload.issues.length === 0,
  });

export type ShiftInput = z.input<typeof shiftInputSchema>;
export type ShiftOutput = z.output<typeof shiftInputSchema>;

/** Partial update: the station of a shift is fixed, so a `stationId` (or any unknown field) is rejected. The merged range is validated against the stored row by the service. */
export const shiftUpdateSchema = z
  .strictObject({
    startsAt: shiftInputSchema.shape.startsAt,
    endsAt: shiftInputSchema.shape.endsAt,
    capacity: shiftInputSchema.shape.capacity,
  })
  .partial()
  .refine(b => Object.values(b).some(v => v !== undefined), { error: 'shift.nothingToChange' });

export type ShiftUpdateInput = z.input<typeof shiftUpdateSchema>;
