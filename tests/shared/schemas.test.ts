import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  assignmentInputSchema, shiftInputSchema, timezoneSchema,
} from '#shared/schemas';
import type { SupportedZone } from '#shared/time';

const UUID = '0196a8c4-7b1e-7d2a-9c3f-1a2b3c4d5e6f';

function issuesOf(result: { success: false, error: { issues: { path: PropertyKey[], message: string }[] } }) {
  return result.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('shiftInputSchema', () => {
  const valid = { stationId: UUID, startsAt: '2026-07-10T08:00:00+02:00', endsAt: '2026-07-10T12:00:00Z', capacity: 3 };

  it('parses valid input to Date objects', () => {
    const result = shiftInputSchema.parse(valid);
    expect(result.stationId).toBe(UUID);
    expect(result.capacity).toBe(3);
    expect(result.startsAt.toISOString()).toBe('2026-07-10T06:00:00.000Z');
    expect(result.endsAt.toISOString()).toBe('2026-07-10T12:00:00.000Z');
  });

  it('accepts a shift that crosses midnight', () => {
    expect(shiftInputSchema.safeParse({ ...valid, startsAt: '2026-07-10T22:00:00Z', endsAt: '2026-07-11T02:00:00Z' }).success).toBe(true);
  });

  it.each([
    ['equal', '2026-07-10T08:00:00Z', '2026-07-10T08:00:00Z'],
    ['before', '2026-07-10T08:00:00Z', '2026-07-10T07:00:00Z'],
  ])('end %s start fails with path endsAt', (_label, startsAt, endsAt) => {
    const result = shiftInputSchema.safeParse({ ...valid, startsAt, endsAt });
    expect(result.success).toBe(false);
    if (result.success) {
      return;
    }
    expect(issuesOf(result)).toEqual([{ path: 'endsAt', message: 'shift.endBeforeStart' }]);
  });

  it('rejects an invalid ISO string and a date-time without offset', () => {
    expect(shiftInputSchema.safeParse({ ...valid, startsAt: 'tomorrow morning' }).success).toBe(false);
    expect(shiftInputSchema.safeParse({ ...valid, startsAt: '2026-07-10T08:00:00' }).success).toBe(false);
  });

  it('rejects instants outside 2000 to 2100', () => {
    expect(shiftInputSchema.safeParse({ ...valid, startsAt: '1999-12-31T23:00:00Z', endsAt: '2026-07-10T12:00:00Z' }).success).toBe(false);
    expect(shiftInputSchema.safeParse({ ...valid, endsAt: '2101-01-02T00:00:00Z' }).success).toBe(false);
  });

  it('rejects a station id that is not a UUID or missing', () => {
    expect(shiftInputSchema.safeParse({ ...valid, stationId: 'station-1' }).success).toBe(false);
    expect(shiftInputSchema.safeParse({ ...valid, stationId: undefined }).success).toBe(false);
  });

  it.each([0, -1, 1.5, '2', 1001, undefined])('rejects capacity %j', (capacity) => {
    expect(shiftInputSchema.safeParse({ ...valid, capacity }).success).toBe(false);
  });

  it.each([1, 1000])('accepts capacity %j', (capacity) => {
    expect(shiftInputSchema.safeParse({ ...valid, capacity }).success).toBe(true);
  });
});

describe('timezoneSchema', () => {
  it('accepts Europe/Berlin', () => {
    expect(timezoneSchema.parse('Europe/Berlin')).toBe('Europe/Berlin');
  });

  it.each(['Mars/Olympus', 'America/New_York'])('rejects %s (not in ZONES)', (zone) => {
    expect(timezoneSchema.safeParse(zone).success).toBe(false);
  });

  it('defaults to Europe/Berlin when undefined', () => {
    expect(timezoneSchema.parse(undefined)).toBe('Europe/Berlin');
  });

  it('infers SupportedZone', () => {
    expectTypeOf<ReturnType<typeof timezoneSchema.parse>>().toEqualTypeOf<SupportedZone>();
  });
});

describe('assignmentInputSchema', () => {
  it('accepts UUID ids', () => {
    expect(assignmentInputSchema.safeParse({ shiftId: UUID }).success).toBe(true);
  });

  it('rejects non-UUID ids', () => {
    expect(assignmentInputSchema.safeParse({ shiftId: 'shift-1' }).success).toBe(false);
  });
});
