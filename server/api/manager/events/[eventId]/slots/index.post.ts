import { setResponseStatus } from 'h3'
import { createSlot } from '#modules/slots'
import { slotInputSchema } from '#shared/schemas'
import { defineManagerHandler } from '../../../../../utils/handlers'
import { slotResponse } from '../../../../../utils/planning-response'

export default defineManagerHandler({ body: slotInputSchema }, async (ctx) => {
  const row = await createSlot(ctx.deps, { eventId: ctx.eventId, ...ctx.body })
  setResponseStatus(ctx.event, 201)
  return slotResponse(row)
})
