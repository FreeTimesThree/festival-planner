export const LOGIN_PATH = '/login';
export const MANAGER_HOME = '/manager';

/**
 * Default-deny for pages: where to send the visitor, or null to let the route through.
 * Signed out: every page except the public ones goes to the login page (the start page `/` is not public yet).
 * Signed in: the login page and the start page lead to `MANAGER_HOME`, which is only the fallback: the middleware picks the real landing page from the person's events (`landingTarget`).
 */
export function guardRoute(route: { path: string, isPublic: boolean }, signedIn: boolean): string | null {
  if (!signedIn) {
    return route.isPublic ? null : LOGIN_PATH;
  }
  if (route.path === LOGIN_PATH || route.path === '/') {
    return MANAGER_HOME;
  }
  return null;
}
