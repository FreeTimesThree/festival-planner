import { updateShift } from '#modules/shifts';
import { shiftUpdateSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../../../utils/handlers';
import { loadShiftResponse } from '../../../../../../utils/planning-response';
import { uuidParam } from '../../../../../../utils/route-params';

export default defineManagerHandler({ body: shiftUpdateSchema }, async (ctx) => {
  const row = await updateShift(ctx.deps, { eventId: ctx.eventId, shiftId: uuidParam(ctx.event, 'shiftId'), ...ctx.body });
  return loadShiftResponse(ctx.deps.db, ctx.eventId, row.id);
});
