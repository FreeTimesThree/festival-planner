import { getRouterParam } from 'h3';
import { getLoginStatus } from '#modules/identity';
import { defineManagerHandler } from '../../../../../../utils/handlers';

export default defineManagerHandler(async ctx => ({
  status: await getLoginStatus(ctx.deps, {
    actorId: ctx.auth.person.id,
    eventId: ctx.eventId,
    personId: getRouterParam(ctx.event, 'personId') ?? '',
  }),
}));
