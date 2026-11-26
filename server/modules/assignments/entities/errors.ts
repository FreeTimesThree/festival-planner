import type { EventStatus } from '#shared/domain'

/** The person's other shift that overlaps the requested one (shown as station plus time). */
export interface OverlapConflict {
  shiftId: string
  stationId: string
  stationName: string
  startsAt: Date
  endsAt: Date
}

export class OverlapError extends Error {
  readonly code = 'overlap'

  constructor(readonly conflict: OverlapConflict) {
    super(`Overlaps with the shift at ${conflict.stationName} (${conflict.startsAt.toISOString()} to ${conflict.endsAt.toISOString()})`)
    this.name = 'OverlapError'
  }
}

export class ShiftFullError extends Error {
  readonly code = 'shift_full'

  constructor(readonly capacity: number, readonly current: number) {
    super(`Shift is full (${current}/${capacity})`)
    this.name = 'ShiftFullError'
  }
}

/** The person already holds this shift. */
export class AlreadySignedUpError extends Error {
  readonly code = 'already_signed_up'

  constructor(readonly shiftId: string) {
    super(`Already signed up for shift ${shiftId}`)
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

export class ShiftStartedError extends Error {
  readonly code = 'shift_started'

  constructor(readonly startsAt: Date) {
    super(`Shift already started at ${startsAt.toISOString()}`)
    this.name = 'ShiftStartedError'
  }
}

/** Unknown shift id, or a shift of another event (the lookup is always filtered by event id). */
export class ShiftNotFoundError extends Error {
  readonly code = 'shift_not_found'

  constructor(readonly shiftId: string) {
    super(`Shift not found in this event: ${shiftId}`)
    this.name = 'ShiftNotFoundError'
  }
}
