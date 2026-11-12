import { z } from 'zod'

/** Helpers needed at a station in one slot. Zero is not allowed: a station that is not needed has no row. */
export const requiredSchema = z
  .number({ error: 'stationSlot.requiredInvalid' })
  .int({ error: 'stationSlot.requiredInvalid' })
  .min(1, { error: 'stationSlot.requiredTooLow' })
  .max(1000, { error: 'stationSlot.requiredTooHigh' })

export type RequiredInput = z.input<typeof requiredSchema>
