import type { EventCreateInput, EventDto, EventStatusInput, EventUpdateInput } from './api-types';

/** Routes: `GET /api/me/events`, `POST /api/me/events`, `GET|PATCH /api/manager/events/:eventId`, `POST /api/owner/events/:eventId/status`. */
export function useEventApi() {
  const api = useApiClient();
  const eventPath = (eventId: string) => `/api/manager/events/${encodeURIComponent(eventId)}`;

  return {
    /** Events the signed-in person is a member of, with their role flags. */
    listOwn: () => api.get<EventDto[]>('/api/me/events'),
    /** Creates an event (allowlisted persons only; the server refuses others). */
    create: (input: EventCreateInput) => api.post<EventDto>('/api/me/events', input),
    get: (eventId: string) => api.get<EventDto>(eventPath(eventId)),
    update: (eventId: string, input: EventUpdateInput) => api.patch<EventDto>(eventPath(eventId), input),
    setStatus: (eventId: string, status: EventStatusInput) =>
      api.post<EventDto>(`/api/owner/events/${encodeURIComponent(eventId)}/status`, { status }),
  };
}
