import { listOwnerAllowlist } from '#modules/identity';
import { definePlatformHandler } from '../../../utils/handlers';

export default definePlatformHandler(async ctx => ({ emails: await listOwnerAllowlist(ctx.deps) }));
