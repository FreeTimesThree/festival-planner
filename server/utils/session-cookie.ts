import { deleteCookie, getCookie, setCookie } from 'h3';
import type { H3Event } from 'h3';
import { IDENTITY_LIMITS } from '#modules/identity';

/** `__Host-` needs `Secure`, so the prefixed name is used only for https. */
export const sessionCookieName = (secure: boolean): string => (secure ? '__Host-session' : 'session');

const flags = (secure: boolean) => ({ httpOnly: true, sameSite: 'lax', path: '/', secure }) as const;

export const readSessionToken = (event: H3Event, { secure }: { secure: boolean }): string | undefined =>
  getCookie(event, sessionCookieName(secure)) || undefined;

/** `maxAgeSeconds` defaults to the idle TTL (a fresh login); renewals pass the time left under the absolute cap. */
export function setSessionCookie(
  event: H3Event,
  token: string,
  { secure }: { secure: boolean },
  maxAgeSeconds: number = Math.floor(IDENTITY_LIMITS.sessionTtlMs / 1000),
): void {
  const name = sessionCookieName(secure);
  // A cookie already queued for this response (renewal by the middleware) must not be sent twice.
  const queued = event.node.res.getHeader('set-cookie');
  if (queued !== undefined) {
    const kept = [queued].flat().map(String).filter(line => !line.startsWith(`${name}=`));
    if (kept.length) {
      event.node.res.setHeader('set-cookie', kept);
    }
    else {
      event.node.res.removeHeader('set-cookie');
    }
  }
  setCookie(event, name, token, { ...flags(secure), maxAge: maxAgeSeconds });
}

export function clearSessionCookie(event: H3Event, { secure }: { secure: boolean }): void {
  deleteCookie(event, sessionCookieName(secure), flags(secure));
}
