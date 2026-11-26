/** Another shift of a helper who is signed up for the changed shift (overlap with the helper's other shift). */
export interface ShiftOverlapConflict {
  shiftId: string
  stationId: string
  stationName: string
  startsAt: Date
  endsAt: Date
}

export interface ShiftTimeChangeConflict { personId: string, conflict: ShiftOverlapConflict }

export class ShiftNotFoundError extends Error {
  readonly code = 'shift_not_found'

  constructor(readonly shiftId: string) {
    super(`Shift not found in this event: ${shiftId}`)
    this.name = 'ShiftNotFoundError'
  }
}

/** Unknown station id, or a station of another event. */
export class ShiftStationNotFoundError extends Error {
  readonly code = 'station_not_found'

  constructor(readonly stationId: string) {
    super(`Station not found in this event: ${stationId}`)
    this.name = 'ShiftStationNotFoundError'
  }
}

export class ShiftChangeConflictError extends Error {
  readonly code = 'shift_change_conflict'

  constructor(readonly conflicts: ShiftTimeChangeConflict[]) {
    super(`Time change would create ${conflicts.length} overlap(s) for signed-up helpers`)
    this.name = 'ShiftChangeConflictError'
  }
}

export class ShiftHasAssignmentsError extends Error {
  readonly code = 'shift_has_assignments'

  constructor(readonly count: number) {
    super(`Shift still has ${count} assignment(s)`)
    this.name = 'ShiftHasAssignmentsError'
  }
}

export class ShiftCapacityBelowAssignmentsError extends Error {
  readonly code = 'shift_capacity_below_assignments'

  constructor(readonly count: number, readonly capacity: number) {
    super(`Capacity ${capacity} is below the ${count} current assignment(s)`)
    this.name = 'ShiftCapacityBelowAssignmentsError'
  }
}
