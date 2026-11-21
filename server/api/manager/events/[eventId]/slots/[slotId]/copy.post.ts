import { z } from 'zod'
import { setResponseStatus } from 'h3'
import { copySlot } from '#modules/slots'
import { slotInputSchema } from '#shared/schemas'
import { defineManagerHandler } from '../../../../../../utils/handlers'
import { slotResponse } from '../../../../../../utils/planning-response'
import { uuidParam } from '../../../../../../utils/route-params'

const body = z.object({
  targetStartsAt: slotInputSchema.shape.startsAt,
  name: slotInputSchema.shape.name.optional(),
  copyStations: z.boolean().default(false),
})

export default defineManagerHandler({ body }, async (ctx) => {
  const row = await copySlot(ctx.deps, { eventId: ctx.eventId, sourceSlotId: uuidParam(ctx.event, 'slotId'), ...ctx.body })
  setResponseStatus(ctx.event, 201)
  return slotResponse(row)
})
