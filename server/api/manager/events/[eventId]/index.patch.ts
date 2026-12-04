import { z } from 'zod';
import { getEventForMember, updateEvent } from '#modules/events';
import { eventInputSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../utils/handlers';
import { eventResponse } from '../../../../utils/event-response';

// Cross-field rules are checked by the service against the stored row (partial changes are validated as a whole).
const body = z
  .object(eventInputSchema.shape)
  .partial()
  .refine(b => Object.values(b).some(v => v !== undefined), { message: 'event.nothingToChange' });

export default defineManagerHandler({ body }, async (ctx) => {
  await updateEvent(ctx.deps, { eventId: ctx.eventId, ...ctx.body, now: ctx.deps.clock() });
  const row = await getEventForMember(ctx.deps, { eventId: ctx.eventId, personId: ctx.auth.person.id });
  return eventResponse(row, row);
});
