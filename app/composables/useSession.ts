import { readonly } from 'vue';
import type { ProfileDto } from './api-types';

/**
 * The signed-in person, shared across components and shared with the server render (`useState`).
 * `person` is null when nobody is signed in or the session was not checked yet.
 * Routes: `GET /api/me`, `POST /api/auth/sign-out`.
 */
export function useSession() {
  const api = useApiClient();
  const person = useState<ProfileDto | null>('session-person', () => null);

  /** Loads the profile; a missing or expired session is not an error, it gives null. */
  async function refresh(): Promise<ProfileDto | null> {
    try {
      person.value = await api.get<ProfileDto>('/api/me');
    }
    catch (err) {
      if (!isApiError(err) || err.code !== 'unauthenticated') {
        throw err;
      }
      person.value = null;
    }
    return person.value;
  }

  async function signOut(): Promise<void> {
    await api.post<null>('/api/auth/sign-out');
    person.value = null;
  }

  return { person: readonly(person), refresh, signOut };
}
