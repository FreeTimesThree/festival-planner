import { setResponseStatus } from 'h3';
import { deleteStation } from '#modules/stations';
import { defineManagerHandler } from '../../../../../../utils/handlers';
import { uuidParam } from '../../../../../../utils/route-params';

export default defineManagerHandler(async (ctx) => {
  await deleteStation(ctx.deps, { eventId: ctx.eventId, stationId: uuidParam(ctx.event, 'stationId') });
  setResponseStatus(ctx.event, 204);
  return null;
});
