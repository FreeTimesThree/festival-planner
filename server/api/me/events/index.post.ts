import { setResponseStatus } from 'h3';
import { z } from 'zod';
import { createEvent } from '#modules/events';
import { eventInputSchema } from '#shared/schemas';
import { defineSessionHandler } from '../../../utils/handlers';
import { eventResponse } from '../../../utils/event-response';

// Cross-field rules (end after start, default language in the list) are checked by the service.
const body = z.object(eventInputSchema.shape);

// A person who is not on the owner allowlist gets the plain 403 from the service.
export default defineSessionHandler({ body }, async (ctx) => {
  const created = await createEvent(ctx.deps, { personId: ctx.auth.person.id, ...ctx.body, now: ctx.deps.clock() });
  setResponseStatus(ctx.event, 201);
  return eventResponse(created, { isManager: true, isOwner: true });
});
