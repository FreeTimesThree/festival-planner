import { setResponseStatus } from 'h3'
import { deleteSlot } from '#modules/slots'
import { defineManagerHandler } from '../../../../../../utils/handlers'
import { uuidParam } from '../../../../../../utils/route-params'

export default defineManagerHandler(async (ctx) => {
  await deleteSlot(ctx.deps, { eventId: ctx.eventId, slotId: uuidParam(ctx.event, 'slotId') })
  setResponseStatus(ctx.event, 204)
  return null
})
