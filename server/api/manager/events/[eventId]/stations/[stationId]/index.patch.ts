import { z } from 'zod';
import { updateStation } from '#modules/stations';
import { defineManagerHandler } from '../../../../../../utils/handlers';
import { stationResponse } from '../../../../../../utils/planning-response';
import { uuidParam } from '../../../../../../utils/route-params';

// Raw strings go to the service, which validates them with the shared schema; an empty location or description clears it.
const body = z
  .object({ name: z.string(), location: z.string(), description: z.string() })
  .partial()
  .refine(b => Object.values(b).some(v => v !== undefined), { message: 'station.nothingToChange' });

export default defineManagerHandler({ body }, async (ctx) => {
  const row = await updateStation(ctx.deps, { eventId: ctx.eventId, stationId: uuidParam(ctx.event, 'stationId'), ...ctx.body });
  return stationResponse(row);
});
