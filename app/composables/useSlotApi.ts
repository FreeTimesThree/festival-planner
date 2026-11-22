import type { SlotCopyInput, SlotCreateInput, SlotDto, SlotStationAddInput, SlotStationDto, SlotStationsDto, SlotUpdateInput } from './api-types'

/** Routes: `/api/manager/events/:eventId/slots` (list, create) and `.../slots/:slotId` (update, delete, copy, stations). */
export function useSlotApi() {
  const api = useApiClient()
  const slotsPath = (eventId: string) => `/api/manager/events/${encodeURIComponent(eventId)}/slots`
  const slotPath = (eventId: string, slotId: string) => `${slotsPath(eventId)}/${encodeURIComponent(slotId)}`
  const slotStationsPath = (eventId: string, slotId: string) => `${slotPath(eventId, slotId)}/stations`

  return {
    list: (eventId: string) => api.get<SlotDto[]>(slotsPath(eventId)),
    create: (eventId: string, input: SlotCreateInput) => api.post<SlotDto>(slotsPath(eventId), input),
    update: (eventId: string, slotId: string, input: SlotUpdateInput) => api.patch<SlotDto>(slotPath(eventId, slotId), input),
    remove: (eventId: string, slotId: string) => api.remove(slotPath(eventId, slotId)),
    /** Copies a shift to another start time; the server keeps the length and refuses an archived event. */
    copy: (eventId: string, slotId: string, input: SlotCopyInput) => api.post<SlotDto>(`${slotPath(eventId, slotId)}/copy`, input),
    /** Stations of one shift with their numbers, and the floater. */
    listStations: (eventId: string, slotId: string) => api.get<SlotStationsDto>(slotStationsPath(eventId, slotId)),
    addStation: (eventId: string, slotId: string, input: SlotStationAddInput) =>
      api.post<SlotStationDto>(slotStationsPath(eventId, slotId), input),
    setRequired: (eventId: string, slotId: string, stationId: string, required: number) =>
      api.put<SlotStationDto>(`${slotStationsPath(eventId, slotId)}/${encodeURIComponent(stationId)}`, { required }),
    removeStation: (eventId: string, slotId: string, stationId: string) =>
      api.remove(`${slotStationsPath(eventId, slotId)}/${encodeURIComponent(stationId)}`),
  }
}
