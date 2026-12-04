import { z } from 'zod';
import { addOwnerAllowlist } from '#modules/identity';
import { definePlatformHandler } from '../../../utils/handlers';

const body = z.object({ email: z.string().max(320) });

// The service is idempotent and does not say whether the row existed, so the answer is always 200.
export default definePlatformHandler({ body }, async ctx => ({ email: await addOwnerAllowlist(ctx.deps, { email: ctx.body.email }) }));
