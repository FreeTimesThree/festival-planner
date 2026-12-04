import type { ShiftDto, ShiftInput, ShiftUpdateInput } from './api-types';

/** Routes: `/api/manager/events/:eventId/shifts` (list, create) and `.../shifts/:shiftId` (update, delete). */
export function useShiftApi() {
  const api = useApiClient();
  const shiftsPath = (eventId: string) => `/api/manager/events/${encodeURIComponent(eventId)}/shifts`;
  const shiftPath = (eventId: string, shiftId: string) => `${shiftsPath(eventId)}/${encodeURIComponent(shiftId)}`;

  return {
    list: (eventId: string) => api.get<ShiftDto[]>(shiftsPath(eventId)),
    create: (eventId: string, input: ShiftInput) => api.post<ShiftDto>(shiftsPath(eventId), input),
    update: (eventId: string, shiftId: string, input: ShiftUpdateInput) => api.patch<ShiftDto>(shiftPath(eventId, shiftId), input),
    remove: (eventId: string, shiftId: string) => api.remove(shiftPath(eventId, shiftId)),
  };
}
