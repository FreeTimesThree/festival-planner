import { listSlotStations } from '#modules/stations'
import { defineManagerHandler } from '../../../../../../../utils/handlers'
import { slotStationResponse } from '../../../../../../../utils/planning-response'
import { uuidParam } from '../../../../../../../utils/route-params'

export default defineManagerHandler(async (ctx) => {
  const { stations, floater } = await listSlotStations(ctx.deps.db, { eventId: ctx.eventId, slotId: uuidParam(ctx.event, 'slotId') })
  return { stations: stations.map(slotStationResponse), floater: floater ? slotStationResponse(floater) : null }
})
