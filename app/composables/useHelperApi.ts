import type { HelperCountsDto, HelperPlanDto } from './api-types';

/**
 * Routes: `GET /api/helper/events/:eventId/plan`, `POST .../assignments` (sign up), `DELETE .../assignments/:shiftId`
 * (sign out) and `POST .../assignments/:shiftId/move` (switch). The writing calls answer the new fill status.
 */
export function useHelperApi() {
  const api = useApiClient();
  const eventPath = (eventId: string) => `/api/helper/events/${encodeURIComponent(eventId)}`;
  const assignmentsPath = (eventId: string) => `${eventPath(eventId)}/assignments`;
  const assignmentPath = (eventId: string, shiftId: string) => `${assignmentsPath(eventId)}/${encodeURIComponent(shiftId)}`;

  return {
    plan: (eventId: string) => api.get<HelperPlanDto>(`${eventPath(eventId)}/plan`),
    signUp: (eventId: string, shiftId: string) => api.post<HelperCountsDto>(assignmentsPath(eventId), { shiftId }),
    signOut: (eventId: string, shiftId: string) => api.remove<HelperCountsDto>(assignmentPath(eventId, shiftId)),
    move: (eventId: string, fromShiftId: string, toShiftId: string) =>
      api.post<HelperCountsDto>(`${assignmentPath(eventId, fromShiftId)}/move`, { toShiftId }),
  };
}

export type HelperApi = ReturnType<typeof useHelperApi>;
