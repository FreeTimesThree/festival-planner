import { listStations } from '#modules/stations';
import { defineManagerHandler } from '../../../../../utils/handlers';
import { stationResponse } from '../../../../../utils/planning-response';

export default defineManagerHandler(async (ctx) => {
  const rows = await listStations(ctx.deps.db, ctx.eventId);
  return rows.map(stationResponse);
});
