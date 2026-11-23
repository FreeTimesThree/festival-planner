import { z } from 'zod'
import { isInstantInRange } from '#shared/domain'

const isoDateTime = z.iso
  .datetime({ offset: true, error: 'slot.dateTimeInvalid' })
  .transform(value => new Date(value))
  .refine(isInstantInRange, { error: 'slot.dateTimeInvalid' })

export const slotInputSchema = z
  .object({
    name: z
      .string({ error: 'slot.nameRequired' })
      .trim()
      .min(1, { error: 'slot.nameRequired' })
      .max(100, { error: 'slot.nameTooLong' }),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
  })
  .refine(slot => slot.endsAt.getTime() > slot.startsAt.getTime(), {
    error: 'slot.endBeforeStart',
    path: ['endsAt'],
    // Only compare when both dates parsed; otherwise the field issues are reported alone.
    when: payload => payload.issues.length === 0,
  })

export type SlotInput = z.input<typeof slotInputSchema>
export type SlotOutput = z.output<typeof slotInputSchema>
