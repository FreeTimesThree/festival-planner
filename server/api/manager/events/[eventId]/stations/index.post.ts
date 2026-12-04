import { setResponseStatus } from 'h3';
import { createStation } from '#modules/stations';
import { stationInputSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../../utils/handlers';
import { stationResponse } from '../../../../../utils/planning-response';

export default defineManagerHandler({ body: stationInputSchema }, async (ctx) => {
  const row = await createStation(ctx.deps, { eventId: ctx.eventId, ...ctx.body });
  setResponseStatus(ctx.event, 201);
  return stationResponse(row);
});
