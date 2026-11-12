import type { SlotTimeChangeConflict } from '#modules/assignments'

export class SlotChangeConflictError extends Error {
  readonly code = 'slot_change_conflict'

  constructor(readonly conflicts: SlotTimeChangeConflict[]) {
    super(`Time change would create ${conflicts.length} overlap(s) for signed-up helpers`)
    this.name = 'SlotChangeConflictError'
  }
}

export class SlotHasAssignmentsError extends Error {
  readonly code = 'slot_has_assignments'

  constructor(readonly count: number) {
    super(`Slot still has ${count} assignment(s)`)
    this.name = 'SlotHasAssignmentsError'
  }
}
