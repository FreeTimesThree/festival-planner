import { ERROR_CODE } from '#shared/domain';
/** Unknown station id, or a station of another event (the lookup is always filtered by event id). */
export class StationNotFoundError extends Error {
  readonly code = ERROR_CODE.STATION_NOT_FOUND;

  constructor(readonly stationId: string) {
    super(`Station not found in this event: ${stationId}`);
    this.name = 'StationNotFoundError';
  }
}

export class StationHasAssignmentsError extends Error {
  readonly code = ERROR_CODE.STATION_HAS_ASSIGNMENTS;

  constructor(readonly count: number) {
    super(`Station still has ${count} assignment(s)`);
    this.name = 'StationHasAssignmentsError';
  }
}
