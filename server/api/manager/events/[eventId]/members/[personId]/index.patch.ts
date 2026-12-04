import { getRouterParam } from 'h3';
import { setMemberRole } from '#modules/events';
import { memberRoleInputSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../../../utils/handlers';

// A malformed, unknown or foreign `personId` is answered 403 like every other denial (checked in the service).
export default defineManagerHandler({ body: memberRoleInputSchema }, async ctx =>
  setMemberRole(ctx.deps, {
    eventId: ctx.eventId,
    personId: getRouterParam(ctx.event, 'personId') ?? '',
    role: ctx.body.role,
  }),
);
