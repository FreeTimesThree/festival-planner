import { setResponseStatus } from 'h3';
import { deleteShift } from '#modules/shifts';
import { defineManagerHandler } from '../../../../../../utils/handlers';
import { uuidParam } from '../../../../../../utils/route-params';

export default defineManagerHandler(async (ctx) => {
  await deleteShift(ctx.deps, { eventId: ctx.eventId, shiftId: uuidParam(ctx.event, 'shiftId') });
  setResponseStatus(ctx.event, 204);
  return null;
});
