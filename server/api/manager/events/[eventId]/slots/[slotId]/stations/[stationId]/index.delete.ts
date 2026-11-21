import { setResponseStatus } from 'h3'
import { removeStationSlot } from '#modules/stations'
import { defineManagerHandler } from '../../../../../../../../utils/handlers'
import { uuidParam } from '../../../../../../../../utils/route-params'

export default defineManagerHandler(async (ctx) => {
  await removeStationSlot(ctx.deps, {
    eventId: ctx.eventId,
    slotId: uuidParam(ctx.event, 'slotId'),
    stationId: uuidParam(ctx.event, 'stationId'),
  })
  setResponseStatus(ctx.event, 204)
  return null
})
