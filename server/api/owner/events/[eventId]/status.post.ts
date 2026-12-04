import { z } from 'zod';
import { setEventStatus } from '#modules/events';
import { eventStatusInputSchema } from '#shared/schemas';
import { defineOwnerHandler } from '../../../../utils/handlers';
import { eventResponse } from '../../../../utils/event-response';

const body = z.object({ status: eventStatusInputSchema });

export default defineOwnerHandler({ body }, async (ctx) => {
  const row = await setEventStatus(ctx.deps, { eventId: ctx.eventId, status: ctx.body.status });
  return eventResponse(row, ctx.access);
});
