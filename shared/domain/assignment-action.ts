import type { ObjectValues } from '#shared/types';

export const ASSIGNMENT_ACTION = {
  SIGNED_UP: 'signed_up',
  STATION_CHANGED: 'station_changed',
  WITHDRAWN: 'withdrawn',
  ASSIGNED_BY_MANAGER: 'assigned_by_manager',
  REMOVED_BY_MANAGER: 'removed_by_manager',
  MOVED_BY_MANAGER: 'moved_by_manager',
} as const;
export type AssignmentAction = ObjectValues<typeof ASSIGNMENT_ACTION>;
