import { z } from 'zod'
import { setResponseStatus } from 'h3'
import { addStationToSlot, listSlotStations } from '#modules/stations'
import { requiredSchema, stationInputSchema } from '#shared/schemas'
import { defineManagerHandler } from '../../../../../../../utils/handlers'
import { slotStationResponse } from '../../../../../../../utils/planning-response'
import { toUuid, uuidParam } from '../../../../../../../utils/route-params'

// Exactly one of stationId and newStation is checked by the service (400 station_selection_invalid).
const body = z.object({
  stationId: z.string().optional(),
  newStation: stationInputSchema.optional(),
  required: requiredSchema,
})

export default defineManagerHandler({ body }, async (ctx) => {
  const slotId = uuidParam(ctx.event, 'slotId')
  const { station } = await addStationToSlot(ctx.deps, {
    eventId: ctx.eventId,
    slotId,
    stationId: ctx.body.stationId === undefined ? undefined : toUuid(ctx.body.stationId),
    newStation: ctx.body.newStation,
    required: ctx.body.required,
  })
  const { stations } = await listSlotStations(ctx.deps.db, { eventId: ctx.eventId, slotId })
  setResponseStatus(ctx.event, 201)
  return slotStationResponse(stations.find(s => s.station.id === station.id)!)
})
