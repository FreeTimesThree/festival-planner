import { z } from 'zod';
import { InvalidCodeError, signOut, verifyCode } from '#modules/identity';
import { getAppRuntime } from '../../utils/app-deps';
import { definePublicHandler } from '../../utils/handlers';
import { readSessionToken, setSessionCookie } from '../../utils/session-cookie';

const body = z.object({ address: z.string().max(320), code: z.string().max(64) });

export default definePublicHandler({ body }, async (ctx) => {
  const { config } = getAppRuntime();
  const result = await verifyCode(ctx.deps, { address: ctx.body.address, code: ctx.body.code, ip: ctx.ip });
  // All failure reasons look the same to the caller.
  if (!result.ok) {
    throw new InvalidCodeError();
  }
  // Session renewal: a session that came with the request ends here.
  const old = readSessionToken(ctx.event, { secure: config.secureCookies });
  if (old) {
    await signOut(ctx.deps, old);
  }
  setSessionCookie(ctx.event, result.token, { secure: config.secureCookies });
  return { ok: true };
});
