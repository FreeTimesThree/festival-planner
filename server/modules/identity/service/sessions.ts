import { hashToken, isWellFormedToken, sessionCookieMaxAgeSeconds, sessionState } from '../entities';
import { deleteSessionById, deleteSessionByTokenHash, findSessionByTokenHash, touchSession, type SessionPerson } from '../outbound';
import type { IdentityDeps } from './deps';

export type { SessionPerson };

export interface CurrentSession {
  sessionId: string
  person: SessionPerson
  /** Present only when this call just moved `last_active_at`: the caller renews the cookie with this Max-Age (seconds). */
  cookieMaxAgeSeconds?: number
}

export type SessionDeps = Pick<IdentityDeps, 'db' | 'clock' | 'limits'>;

/**
 * Session for the raw token, or null. Slides `last_active_at` at most once per touch interval (and then
 * reports `cookieMaxAgeSeconds`); a session idle past the TTL or older than the absolute cap is deleted. Concurrent touches are harmless, so nothing is locked.
 */
export async function getSession(deps: SessionDeps, token: string): Promise<CurrentSession | null> {
  if (!isWellFormedToken(token)) {
    return null;
  }
  const found = await findSessionByTokenHash(deps.db, hashToken(token));
  if (!found) {
    return null;
  }

  const now = deps.clock();
  const state = sessionState(found, now, deps.limits);
  if (state === 'expired') {
    await deleteSessionById(deps.db, found.sessionId);
    return null;
  }
  if (!state.touch) {
    return { sessionId: found.sessionId, person: found.person };
  }
  await touchSession(deps.db, found.sessionId, now);
  return {
    sessionId: found.sessionId,
    person: found.person,
    cookieMaxAgeSeconds: sessionCookieMaxAgeSeconds(found.createdAt, now, deps.limits),
  };
}

/** Deletes the session of the token; idempotent. */
export async function signOut(deps: Pick<IdentityDeps, 'db'>, token: string): Promise<void> {
  if (!isWellFormedToken(token)) {
    return;
  }
  await deleteSessionByTokenHash(deps.db, hashToken(token));
}
