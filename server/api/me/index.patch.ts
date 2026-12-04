import { z } from 'zod';
import { getProfile, setLocale, setName } from '#modules/identity';
import { localeSchema, personNameSchema } from '#shared/schemas';
import { defineSessionHandler } from '../../utils/handlers';

const body = z
  .object({ name: personNameSchema.optional(), locale: localeSchema.optional() })
  .refine(b => b.name !== undefined || b.locale !== undefined, { message: 'person.nothingToChange' });

export default defineSessionHandler({ body }, async (ctx) => {
  const personId = ctx.auth.person.id;
  if (ctx.body.name !== undefined) {
    await setName(ctx.deps, { personId, name: ctx.body.name });
  }
  if (ctx.body.locale !== undefined) {
    await setLocale(ctx.deps, { personId, locale: ctx.body.locale });
  }
  return getProfile(ctx.deps, personId);
});
