import { setResponseStatus } from 'h3';
import { z } from 'zod';
import { requestCode } from '#modules/identity';
import { localeSchema } from '#shared/schemas';
import { definePublicHandler } from '../../utils/handlers';

const body = z.object({ address: z.string().max(320), locale: localeSchema.optional() });

export default definePublicHandler({ body }, async (ctx) => {
  await requestCode(ctx.deps, { address: ctx.body.address, ip: ctx.ip, locale: ctx.locale });
  setResponseStatus(ctx.event, 202);
  return { ok: true };
});
