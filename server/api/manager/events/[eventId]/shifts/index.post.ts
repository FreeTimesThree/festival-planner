import { setResponseStatus } from 'h3';
import { createShift } from '#modules/shifts';
import { shiftInputSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../../utils/handlers';
import { loadShiftResponse } from '../../../../../utils/planning-response';

export default defineManagerHandler({ body: shiftInputSchema }, async (ctx) => {
  const row = await createShift(ctx.deps, { eventId: ctx.eventId, ...ctx.body });
  setResponseStatus(ctx.event, 201);
  return loadShiftResponse(ctx.deps.db, ctx.eventId, row.id);
});
