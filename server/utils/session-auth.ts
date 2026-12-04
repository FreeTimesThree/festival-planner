import type { H3Event } from 'h3';
import { getSession, UnauthenticatedError, type SessionPerson } from '#modules/identity';
import { readSessionToken } from './session-cookie';
import type { AppRuntime } from './app-deps';

export interface Auth { person: SessionPerson, sessionId: string }

declare module 'h3' {
  interface H3EventContext {
    /** Set by the session middleware: the session of the cookie, or null. Undefined when the middleware did not run. */
    auth?: Auth | null
    /** Set with `auth` when the lookup just touched the session: Max-Age (seconds) for the renewed cookie. Only the middleware writes it out. */
    sessionCookieMaxAge?: number
  }
}

/** Looks the session up once per request and caches the result on the event context. */
export async function loadAuth(event: H3Event, runtime: AppRuntime): Promise<Auth | null> {
  if (event.context.auth !== undefined) {
    return event.context.auth;
  }
  const token = readSessionToken(event, { secure: runtime.config.secureCookies });
  const found = token ? await getSession(runtime.deps, token) : null;
  if (found?.cookieMaxAgeSeconds !== undefined) {
    event.context.sessionCookieMaxAge = found.cookieMaxAgeSeconds;
  }
  event.context.auth = found ? { person: found.person, sessionId: found.sessionId } : null;
  return event.context.auth;
}

/** Auth of the request or `UnauthenticatedError`. Wrappers call this themselves, not only the middleware. */
export async function requireAuth(event: H3Event, runtime: AppRuntime): Promise<Auth> {
  const auth = await loadAuth(event, runtime);
  if (!auth) {
    throw new UnauthenticatedError();
  }
  return auth;
}
