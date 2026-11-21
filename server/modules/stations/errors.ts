export class FloaterStationProtectedError extends Error {
  readonly code = 'floater_station_protected'

  constructor(readonly stationId: string) {
    super('The floater station cannot be edited or deleted')
    this.name = 'FloaterStationProtectedError'
  }
}

export class FloaterStationExistsError extends Error {
  readonly code = 'floater_station_exists'

  constructor(readonly eventId: string) {
    super(`Event already has a floater station: ${eventId}`)
    this.name = 'FloaterStationExistsError'
  }
}

export class FloaterHasNoStaffingError extends Error {
  readonly code = 'floater_has_no_staffing'

  constructor(readonly stationId: string) {
    super('The floater station has no required staffing')
    this.name = 'FloaterHasNoStaffingError'
  }
}

export class StationHasAssignmentsError extends Error {
  readonly code = 'station_has_assignments'

  constructor(readonly count: number) {
    super(`Station still has ${count} assignment(s)`)
    this.name = 'StationHasAssignmentsError'
  }
}

export class StationSlotHasAssignmentsError extends Error {
  readonly code = 'station_slot_has_assignments'

  constructor(readonly count: number) {
    super(`Station slot still has ${count} assignment(s)`)
    this.name = 'StationSlotHasAssignmentsError'
  }
}

export class StationSelectionError extends Error {
  readonly code = 'station_selection_invalid'

  constructor() {
    super('Give exactly one of stationId and newStation')
    this.name = 'StationSelectionError'
  }
}
