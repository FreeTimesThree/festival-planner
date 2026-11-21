import { listSlotsWithPhase } from '#modules/slots'
import { defineManagerHandler } from '../../../../../utils/handlers'
import { slotResponse } from '../../../../../utils/planning-response'

export default defineManagerHandler(async (ctx) => {
  const rows = await listSlotsWithPhase(ctx.deps.db, ctx.eventId)
  return rows.map(slotResponse)
})
