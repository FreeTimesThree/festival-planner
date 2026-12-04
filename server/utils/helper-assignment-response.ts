import type { AssignmentResult } from '#modules/assignments';

/** Fill status of the touched shifts after a helper change (mirrors `HelperCountsDto`). */
export function helperCountsResponse(result: AssignmentResult) {
  return { counts: result.changes.map(c => ({ shiftId: c.shiftId, capacity: c.capacity, count: c.countAfter })) };
}
