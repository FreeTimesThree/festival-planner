// Public entry point of the stations module: other modules import only from here.
export {
  createFloaterStation,
  createStation,
  deleteStation,
  listStations,
  listStationSlots,
  removeStationSlot,
  setRequired,
  updateStation,
} from './service'
export type { Station, StationSlot } from './service'
export * from './errors'
