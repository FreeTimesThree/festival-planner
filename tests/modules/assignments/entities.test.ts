import { describe, expect, it } from 'vitest'
import {
  AlreadySignedUpError, EventNotOngoingError, NotManagerError, NotMemberError, NotSignedUpError,
  OverlapError, OverstaffingNeedsConfirmation, SlotStartedError, StationFullError, StationNotInSlotError,
  findOverlap, helperMayChange, isFull, isManager, remainingCapacity, understaffed, wouldOverstaff,
} from '../../../server/modules/assignments/entities'

const d = (h: number) => new Date(Date.UTC(2026, 5, 1, h))

describe('findOverlap', () => {
  const items = [
    { id: 'b', startsAt: d(12), endsAt: d(14) },
    { id: 'a', startsAt: d(10), endsAt: d(12) },
    { id: 'c', startsAt: d(13), endsAt: d(15) },
  ]
  it('returns null for touching ranges', () => {
    expect(findOverlap({ startsAt: d(8), endsAt: d(10) }, items)).toBeNull()
    expect(findOverlap({ startsAt: d(15), endsAt: d(16) }, items)).toBeNull()
  })
  it('returns the earliest conflicting item', () => {
    expect(findOverlap({ startsAt: d(11), endsAt: d(13) }, items)?.id).toBe('a')
    expect(findOverlap({ startsAt: d(12), endsAt: d(16) }, items)?.id).toBe('b')
  })
  it('returns null for empty list', () => {
    expect(findOverlap({ startsAt: d(1), endsAt: d(2) }, [])).toBeNull()
  })
})

describe('helperMayChange', () => {
  it('is false at exactly the start, true one ms before', () => {
    expect(helperMayChange(d(10), d(10))).toBe(false)
    expect(helperMayChange(new Date(d(10).getTime() - 1), d(10))).toBe(true)
    expect(helperMayChange(new Date(d(10).getTime() + 1), d(10))).toBe(false)
  })
})

describe('capacity helpers (required 3)', () => {
  it.each([
    [0, 3, false, false, true],
    [2, 1, false, false, true],
    [3, 0, true, true, false],
    [4, 0, true, true, false],
  ])('current %i', (current, remaining, full, overstaff, under) => {
    expect(remainingCapacity(3, current)).toBe(remaining)
    expect(isFull(3, current)).toBe(full)
    expect(wouldOverstaff(3, current)).toBe(overstaff)
    expect(understaffed(3, current)).toBe(under)
  })
  it('wouldOverstaff when already full', () => {
    expect(wouldOverstaff(3, 2)).toBe(false)
    expect(wouldOverstaff(3, 3)).toBe(true)
  })
})

describe('isManager', () => {
  it('manager, owner, plain member', () => {
    expect(isManager({ isManager: true, isOwner: false })).toBe(true)
    expect(isManager({ isManager: false, isOwner: true })).toBe(true)
    expect(isManager({ isManager: false, isOwner: false })).toBe(false)
  })
})

describe('errors', () => {
  it('carry code and data', () => {
    const conflict = { slotId: 's', slotName: 'n', startsAt: d(1), endsAt: d(2), stationId: 'st', stationName: 'sn' }
    const o = new OverlapError(conflict)
    expect([o.code, o.conflict]).toEqual(['overlap', conflict])
    const f = new StationFullError(3, 3)
    expect([f.code, f.required, f.current]).toEqual(['station_full', 3, 3])
    const a = new AlreadySignedUpError('st')
    expect([a.code, a.stationId]).toEqual(['already_signed_up', 'st'])
    expect(new NotSignedUpError().code).toBe('not_signed_up')
    expect(new NotMemberError().code).toBe('not_member')
    expect(new NotManagerError().code).toBe('not_manager')
    const e = new EventNotOngoingError('concept')
    expect([e.code, e.status]).toEqual(['event_not_ongoing', 'concept'])
    const s = new SlotStartedError(d(5))
    expect([s.code, s.startsAt]).toEqual(['slot_started', d(5)])
    expect(new StationNotInSlotError().code).toBe('station_not_in_slot')
    const v = new OverstaffingNeedsConfirmation(3, 3, 4)
    expect([v.code, v.required, v.current, v.resulting]).toEqual(['overstaffing_needs_confirmation', 3, 3, 4])
    expect(v).toBeInstanceOf(Error)
  })
})
