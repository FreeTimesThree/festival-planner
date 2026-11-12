import type { EventStatus } from '#shared/domain'

export interface OverlapConflict {
  slotId: string
  slotName: string
  startsAt: Date
  endsAt: Date
  stationId: string
  stationName: string
}

export class OverlapError extends Error {
  readonly code = 'overlap'

  constructor(readonly conflict: OverlapConflict) {
    super(`Overlaps with slot "${conflict.slotName}" (station ${conflict.stationName})`)
    this.name = 'OverlapError'
  }
}

export class StationFullError extends Error {
  readonly code = 'station_full'

  constructor(readonly required: number, readonly current: number) {
    super(`Station is full (${current}/${required})`)
    this.name = 'StationFullError'
  }
}

export class AlreadySignedUpError extends Error {
  readonly code = 'already_signed_up'

  constructor(readonly stationId: string) {
    super(`Already signed up in this slot at station ${stationId}`)
    this.name = 'AlreadySignedUpError'
  }
}

export class NotSignedUpError extends Error {
  readonly code = 'not_signed_up'

  constructor() {
    super('Not signed up')
    this.name = 'NotSignedUpError'
  }
}

export class NotMemberError extends Error {
  readonly code = 'not_member'

  constructor() {
    super('Not a member of this event')
    this.name = 'NotMemberError'
  }
}

export class NotManagerError extends Error {
  readonly code = 'not_manager'

  constructor() {
    super('Manager role required')
    this.name = 'NotManagerError'
  }
}

export class EventNotOngoingError extends Error {
  readonly code = 'event_not_ongoing'

  constructor(readonly status: EventStatus) {
    super(`Event is not ongoing (status: ${status})`)
    this.name = 'EventNotOngoingError'
  }
}

export class SlotStartedError extends Error {
  readonly code = 'slot_started'

  constructor(readonly startsAt: Date) {
    super(`Slot already started at ${startsAt.toISOString()}`)
    this.name = 'SlotStartedError'
  }
}

export class StationNotInSlotError extends Error {
  readonly code = 'station_not_in_slot'

  constructor() {
    super('Station is not offered in this slot')
    this.name = 'StationNotInSlotError'
  }
}

export class OverstaffingNeedsConfirmation extends Error {
  readonly code = 'overstaffing_needs_confirmation'

  constructor(readonly required: number, readonly current: number, readonly resulting: number) {
    super(`Overstaffing needs confirmation (${resulting}/${required})`)
    this.name = 'OverstaffingNeedsConfirmation'
  }
}

/** Unknown slot id, or a slot of another event (the lookup is always filtered by event id). */
export class SlotNotFoundError extends Error {
  readonly code = 'slot_not_found'

  constructor(readonly slotId: string) {
    super(`Slot not found in this event: ${slotId}`)
    this.name = 'SlotNotFoundError'
  }
}

/** Unknown station id, or a station of another event (the lookup is always filtered by event id). */
export class StationNotFoundError extends Error {
  readonly code = 'station_not_found'

  constructor(readonly stationId: string) {
    super(`Station not found in this event: ${stationId}`)
    this.name = 'StationNotFoundError'
  }
}
