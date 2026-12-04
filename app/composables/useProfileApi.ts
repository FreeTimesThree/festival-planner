import type { ProfileDto } from './api-types';

/** Routes: `PATCH /api/me` (name). */
export function useProfileApi() {
  const api = useApiClient();
  return {
    setName: (name: string) => api.patch<ProfileDto>('/api/me', { name }),
  };
}
