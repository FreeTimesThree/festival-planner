import { defineHelperHandler } from '../../../../utils/handlers';
import { helperPlanResponse } from '../../../../utils/helper-response';

export default defineHelperHandler(ctx => helperPlanResponse(ctx.deps, ctx.eventId, ctx.auth.person.id));
