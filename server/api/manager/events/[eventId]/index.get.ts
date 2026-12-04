import { getEventForMember } from '#modules/events';
import { defineManagerHandler } from '../../../../utils/handlers';
import { eventResponse } from '../../../../utils/event-response';

export default defineManagerHandler(async (ctx) => {
  const row = await getEventForMember(ctx.deps, { eventId: ctx.eventId, personId: ctx.auth.person.id });
  return eventResponse(row, row);
});
