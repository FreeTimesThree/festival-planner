import { setResponseStatus } from 'h3';
import { z } from 'zod';
import { signUp } from '#modules/assignments';
import { defineHelperHandler } from '../../../../../utils/handlers';
import { helperCountsResponse } from '../../../../../utils/helper-assignment-response';
import { toUuid } from '../../../../../utils/route-params';

// A malformed id becomes the nil UUID: the service answers "not found" like for an unknown shift.
const body = z.object({ shiftId: z.string() });

export default defineHelperHandler({ body }, async (ctx) => {
  const result = await signUp(ctx.deps, { eventId: ctx.eventId, shiftId: toUuid(ctx.body.shiftId), personId: ctx.auth.person.id });
  setResponseStatus(ctx.event, 201);
  return helperCountsResponse(result);
});
