import { describe, expect, it } from 'vitest';
import {
  AlreadySignedUpError,
  EventNotOngoingError,
  NameRequiredError,
  NotManagerError,
  NotMemberError,
  NotSignedUpError,
  OverlapError,
  ShiftFullError,
  ShiftStartedError,
} from '#modules/assignments';
import { ForbiddenError } from '#modules/identity';
import { toHttpError } from '../../server/utils/http-errors';

describe('assignment errors to HTTP', () => {
  it('maps the overlap with the conflicting shift as ISO strings', () => {
    const res = toHttpError(new OverlapError({
      shiftId: 's1',
      stationId: 'st1',
      stationName: 'Bar',
      startsAt: new Date('2026-07-01T10:00:00Z'),
      endsAt: new Date('2026-07-01T12:00:00Z'),
    }));
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      code: 'overlap',
      conflict: { shiftId: 's1', stationId: 'st1', stationName: 'Bar', startsAt: '2026-07-01T10:00:00.000Z', endsAt: '2026-07-01T12:00:00.000Z' },
    });
  });

  it('maps a full shift with capacity and current', () => {
    const res = toHttpError(new ShiftFullError(3, 3));
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: 'shift_full', capacity: 3, current: 3 });
  });

  it('maps the other state conflicts to 409 with their code', () => {
    const cases: Array<[unknown, string]> = [
      [new ShiftStartedError(new Date()), 'shift_started'],
      [new AlreadySignedUpError('s1'), 'already_signed_up'],
      [new NotSignedUpError(), 'not_signed_up'],
      [new EventNotOngoingError('archived'), 'event_not_ongoing'],
      [new NameRequiredError(), 'name_required'],
    ];
    for (const [err, code] of cases) {
      const res = toHttpError(err);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ code });
    }
  });

  it('answers not-member and not-manager exactly like forbidden', () => {
    const forbidden = toHttpError(new ForbiddenError());
    expect(toHttpError(new NotMemberError())).toEqual(forbidden);
    expect(toHttpError(new NotManagerError())).toEqual(forbidden);
    expect(forbidden.status).toBe(403);
  });
});
