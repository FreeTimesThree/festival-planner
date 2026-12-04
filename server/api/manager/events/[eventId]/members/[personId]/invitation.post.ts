import { getRouterParam } from 'h3';
import { resendInvitation } from '#modules/events';
import { defineManagerHandler } from '../../../../../../utils/handlers';

// A malformed or unknown `personId` is answered 403 like every other denial (checked in the service);
// the owner gives 409 `owner_protected`. Queues a new mail; the status is `queued` until the worker reports.
export default defineManagerHandler(async (ctx) => {
  await resendInvitation(ctx.deps, { eventId: ctx.eventId, personId: getRouterParam(ctx.event, 'personId') ?? '' });
  return { invitationStatus: 'queued' as const };
});
