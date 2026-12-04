export interface TimeRange {
  startsAt: Date
  endsAt: Date
}

/** Half-open semantics [start, end): ranges that only touch do not overlap. */
export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

export function isValidRange(range: TimeRange): boolean {
  return range.endsAt.getTime() > range.startsAt.getTime();
}
