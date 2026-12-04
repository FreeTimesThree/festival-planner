import { z } from 'zod';
import { changeShift } from '#modules/assignments';
import { defineHelperHandler } from '../../../../../../utils/handlers';
import { helperCountsResponse } from '../../../../../../utils/helper-assignment-response';
import { toUuid, uuidParam } from '../../../../../../utils/route-params';

const body = z.object({ toShiftId: z.string() });

export default defineHelperHandler({ body }, async (ctx) => {
  const result = await changeShift(ctx.deps, {
    eventId: ctx.eventId,
    fromShiftId: uuidParam(ctx.event, 'shiftId'),
    toShiftId: toUuid(ctx.body.toShiftId),
    personId: ctx.auth.person.id,
  });
  return helperCountsResponse(result);
});
