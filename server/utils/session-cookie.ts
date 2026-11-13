import { deleteCookie, getCookie, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { IDENTITY_LIMITS } from '#modules/identity'

/** `__Host-` needs `Secure`, so the prefixed name is used only for https. */
export const sessionCookieName = (secure: boolean): string => (secure ? '__Host-session' : 'session')

const flags = (secure: boolean) => ({ httpOnly: true, sameSite: 'lax', path: '/', secure }) as const

export const readSessionToken = (event: H3Event, { secure }: { secure: boolean }): string | undefined =>
  getCookie(event, sessionCookieName(secure)) || undefined

export function setSessionCookie(event: H3Event, token: string, { secure }: { secure: boolean }): void {
  setCookie(event, sessionCookieName(secure), token, { ...flags(secure), maxAge: Math.floor(IDENTITY_LIMITS.sessionTtlMs / 1000) })
}

export function clearSessionCookie(event: H3Event, { secure }: { secure: boolean }): void {
  deleteCookie(event, sessionCookieName(secure), flags(secure))
}
