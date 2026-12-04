import { withdraw } from '#modules/assignments';
import { defineHelperHandler } from '../../../../../../utils/handlers';
import { helperCountsResponse } from '../../../../../../utils/helper-assignment-response';
import { uuidParam } from '../../../../../../utils/route-params';

export default defineHelperHandler(async (ctx) => {
  const result = await withdraw(ctx.deps, { eventId: ctx.eventId, shiftId: uuidParam(ctx.event, 'shiftId'), personId: ctx.auth.person.id });
  return helperCountsResponse(result);
});
