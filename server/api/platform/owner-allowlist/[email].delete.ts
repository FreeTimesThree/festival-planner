import { getRouterParam, setResponseStatus } from 'h3';
import { removeOwnerAllowlist } from '#modules/identity';
import { definePlatformHandler } from '../../../utils/handlers';

export default definePlatformHandler(async (ctx) => {
  // h3 decodes the path parameter; a malformed escape stays as is and matches nothing.
  await removeOwnerAllowlist(ctx.deps, { email: getRouterParam(ctx.event, 'email', { decode: true }) ?? '' });
  setResponseStatus(ctx.event, 204);
  return null;
});
