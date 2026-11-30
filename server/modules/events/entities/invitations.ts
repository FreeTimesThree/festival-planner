// Pure invitation rules of an event. Error messages carry no address or name.
import { EVENT_STATUS } from '#shared/domain'
import type { EventStatus } from '#shared/domain'

/** A manager may send the invitation again at most once per person per this interval. */
export const INVITATION_RESEND_INTERVAL_MS = 60_000

/** Invitations are sent only while the event runs; in `concept` nobody is invited yet, archived events are closed. */
export class InvitationNotAllowedError extends Error {
  readonly code = 'invitation_not_allowed'

  constructor() {
    super('Invitations can only be sent while the event is ongoing')
    this.name = 'InvitationNotAllowedError'
  }
}

export class InvitationRateLimitedError extends Error {
  readonly code = 'invitation_rate_limited'

  constructor(readonly retryAt: Date) {
    super('The invitation was sent a moment ago, try again later')
    this.name = 'InvitationRateLimitedError'
  }
}

export function invitesAreSent(status: EventStatus): boolean {
  return status === EVENT_STATUS.ONGOING
}

/** The time when the next resend is allowed, or null when it is allowed now. */
export function resendBlockedUntil(lastInvitedAt: Date | null, now: Date): Date | null {
  if (!lastInvitedAt) {
    return null
  }
  const until = new Date(lastInvitedAt.getTime() + INVITATION_RESEND_INTERVAL_MS)
  return until.getTime() > now.getTime() ? until : null
}
