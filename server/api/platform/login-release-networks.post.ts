import { setResponseStatus } from 'h3';
import { releaseNetworks } from '#modules/identity';
import { definePlatformHandler } from '../../utils/handlers';

export default definePlatformHandler(async (ctx) => {
  await releaseNetworks(ctx.deps, { actorId: ctx.auth.person.id });
  setResponseStatus(ctx.event, 204);
  return null;
});
