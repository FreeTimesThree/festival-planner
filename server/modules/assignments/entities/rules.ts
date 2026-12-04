import { rangesOverlap, type TimeRange } from '#shared/time';

/** Capacity is a hard maximum: a shift with `current >= capacity` takes nobody else. */
export function isFull(capacity: number, current: number): boolean {
  return current >= capacity;
}

/** Helpers may change only strictly before the shift start. */
export function helperMayChange(now: Date, shiftStartsAt: Date): boolean {
  return now.getTime() < shiftStartsAt.getTime();
}

/** First existing item (by startsAt) whose range overlaps, half-open (touching ends do not overlap); null if none. */
export function findOverlap<T extends TimeRange>(range: TimeRange, existing: readonly T[]): T | null {
  const sorted = [...existing].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return sorted.find(item => rangesOverlap(range, item)) ?? null;
}

export function isManager(membership: { isManager: boolean, isOwner: boolean }): boolean {
  return membership.isManager || membership.isOwner;
}
