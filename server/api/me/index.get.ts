import { getProfile } from '#modules/identity';
import { defineSessionHandler } from '../../utils/handlers';

export default defineSessionHandler(ctx => getProfile(ctx.deps, ctx.auth.person.id));
