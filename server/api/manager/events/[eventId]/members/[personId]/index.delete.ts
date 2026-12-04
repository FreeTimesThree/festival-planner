import { getRouterParam } from 'h3';
import { removeMember } from '#modules/events';
import { defineManagerHandler } from '../../../../../../utils/handlers';

// Removes the sign-ups of the member in this event too; the acting manager is the author of the log rows.
export default defineManagerHandler(async ctx =>
  removeMember(ctx.deps, {
    eventId: ctx.eventId,
    personId: getRouterParam(ctx.event, 'personId') ?? '',
    actorId: ctx.auth.person.id,
  }),
);
