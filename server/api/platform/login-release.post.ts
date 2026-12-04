import { z } from 'zod';
import { setResponseStatus } from 'h3';
import { releaseAddressLogin } from '#modules/identity';
import { definePlatformHandler } from '../../utils/handlers';

const body = z.object({ email: z.string().max(320) });

// An invalid address is a 400 from the service (`ValidationError`); admins only reach it.
export default definePlatformHandler({ body }, async (ctx) => {
  await releaseAddressLogin(ctx.deps, { actorId: ctx.auth.person.id, address: ctx.body.email });
  setResponseStatus(ctx.event, 204);
  return null;
});
