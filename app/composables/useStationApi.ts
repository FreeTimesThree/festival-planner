import type { StationCreateInput, StationDto, StationUpdateInput } from './api-types';

/** Routes: `/api/manager/events/:eventId/stations` (list, create) and `.../stations/:stationId` (update, delete). */
export function useStationApi() {
  const api = useApiClient();
  const stationsPath = (eventId: string) => `/api/manager/events/${encodeURIComponent(eventId)}/stations`;

  return {
    list: (eventId: string) => api.get<StationDto[]>(stationsPath(eventId)),
    create: (eventId: string, input: StationCreateInput) => api.post<StationDto>(stationsPath(eventId), input),
    update: (eventId: string, stationId: string, input: StationUpdateInput) =>
      api.patch<StationDto>(`${stationsPath(eventId)}/${encodeURIComponent(stationId)}`, input),
    remove: (eventId: string, stationId: string) => api.remove(`${stationsPath(eventId)}/${encodeURIComponent(stationId)}`),
  };
}
