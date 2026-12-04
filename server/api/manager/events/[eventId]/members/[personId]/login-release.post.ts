import { getRouterParam, setResponseStatus } from 'h3';
import { releaseMemberLogin } from '#modules/identity';
import { defineManagerHandler } from '../../../../../../utils/handlers';

// A malformed or unknown `personId` is answered 403 like every other denial (checked in the service).
export default defineManagerHandler(async (ctx) => {
  await releaseMemberLogin(ctx.deps, {
    actorId: ctx.auth.person.id,
    eventId: ctx.eventId,
    personId: getRouterParam(ctx.event, 'personId') ?? '',
  });
  setResponseStatus(ctx.event, 204);
  return null;
});
