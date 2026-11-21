import { z } from 'zod'
import { listSlotStations, setRequired } from '#modules/stations'
import { requiredSchema } from '#shared/schemas'
import { defineManagerHandler } from '../../../../../../../../utils/handlers'
import { slotStationResponse } from '../../../../../../../../utils/planning-response'
import { uuidParam } from '../../../../../../../../utils/route-params'

const body = z.object({ required: requiredSchema })

export default defineManagerHandler({ body }, async (ctx) => {
  const slotId = uuidParam(ctx.event, 'slotId')
  const stationId = uuidParam(ctx.event, 'stationId')
  await setRequired(ctx.deps, { eventId: ctx.eventId, slotId, stationId, required: ctx.body.required })
  const { stations } = await listSlotStations(ctx.deps.db, { eventId: ctx.eventId, slotId })
  return slotStationResponse(stations.find(s => s.station.id === stationId)!)
})
