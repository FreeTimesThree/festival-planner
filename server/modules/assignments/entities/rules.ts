import { rangesOverlap, type TimeRange } from '../../../../shared/time'

export function remainingCapacity(required: number, current: number): number {
  return Math.max(0, required - current)
}

export function isFull(required: number, current: number): boolean {
  return current >= required
}

/** Adding one more person would exceed the required count. */
export function wouldOverstaff(required: number, current: number): boolean {
  return current + 1 > required
}

/** Helpers may change only strictly before the slot start. */
export function helperMayChange(now: Date, slotStartsAt: Date): boolean {
  return now.getTime() < slotStartsAt.getTime()
}

/** First existing item (by startsAt) whose range overlaps, half-open; null if none. */
export function findOverlap<T extends TimeRange>(range: TimeRange, existing: readonly T[]): T | null {
  const sorted = [...existing].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  return sorted.find(item => rangesOverlap(range, item)) ?? null
}

export function isManager(membership: { isManager: boolean, isOwner: boolean }): boolean {
  return membership.isManager || membership.isOwner
}

export function understaffed(required: number, count: number): boolean {
  return count < required
}
