// Public entry point of the slots module: other modules import only from here.
export { copySlot, createSlot, deleteSlot, listSlotsWithPhase, updateSlot } from './service'
export type { Slot, SlotWithPhase } from './service'
export * from './errors'
