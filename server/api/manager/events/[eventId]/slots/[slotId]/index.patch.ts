import { z } from 'zod'
import { updateSlot } from '#modules/slots'
import { slotInputSchema } from '#shared/schemas'
import { defineManagerHandler } from '../../../../../../utils/handlers'
import { slotResponse } from '../../../../../../utils/planning-response'
import { uuidParam } from '../../../../../../utils/route-params'

// The merged range is validated by the service against the stored row.
const body = z
  .object(slotInputSchema.shape)
  .partial()
  .refine(b => Object.values(b).some(v => v !== undefined), { message: 'slot.nothingToChange' })

export default defineManagerHandler({ body }, async (ctx) => {
  const row = await updateSlot(ctx.deps, { eventId: ctx.eventId, slotId: uuidParam(ctx.event, 'slotId'), ...ctx.body })
  return slotResponse(row)
})
