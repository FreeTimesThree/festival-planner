import { setResponseStatus } from 'h3';
import { signOut } from '#modules/identity';
import { getAppRuntime } from '../../utils/app-deps';
import { definePublicHandler } from '../../utils/handlers';
import { clearSessionCookie, readSessionToken } from '../../utils/session-cookie';

export default definePublicHandler(async (ctx) => {
  const { config } = getAppRuntime();
  const token = readSessionToken(ctx.event, { secure: config.secureCookies });
  if (token) {
    await signOut(ctx.deps, token);
  }
  clearSessionCookie(ctx.event, { secure: config.secureCookies });
  setResponseStatus(ctx.event, 204);
  return null;
});
