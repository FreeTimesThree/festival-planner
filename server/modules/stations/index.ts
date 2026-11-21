// Public entry point of the stations module: other modules import only from here.
export {
  addStationToSlot,
  createFloaterStation,
  createStation,
  deleteStation,
  listSlotStations,
  listStations,
  listStationSlots,
  removeStationSlot,
  setRequired,
  updateStation,
} from './service'
export type { SlotStationRow, Station, StationSlot } from './service'
export * from './errors'
