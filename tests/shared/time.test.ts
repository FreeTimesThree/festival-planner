import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  addDays, derivePhase, formatDate, formatDateTime, formatTime, instantToZoned,
  isValidRange, PHASE, rangesOverlap, zonedToInstant, DEFAULT_ZONE,
  type Phase, type SupportedZone,
} from '#shared/time';
import { objectValues } from '#shared/types';

const B = 'Europe/Berlin';
const NY = 'America/New_York';
const z = (s: string) => new Date(s);
const local = (year: number, month: number, day: number, hour: number, minute: number) => ({ year, month, day, hour, minute });

describe('zonedToInstant / instantToZoned', () => {
  it('Berlin spring gap shifts to after the gap', () => {
    expect(zonedToInstant(local(2026, 3, 29, 2, 30), B).toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });
  it('Berlin fall overlap resolves to the first occurrence', () => {
    expect(zonedToInstant(local(2026, 10, 25, 2, 30), B).toISOString()).toBe('2026-10-25T00:30:00.000Z');
    expect(instantToZoned(z('2026-10-25T01:30:00Z'), B)).toMatchObject({ hour: 2, minute: 30 });
  });
  it.each(['2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z', '2026-10-25T00:59:59Z', '2026-10-25T01:00:00Z'])(
    'round trip %s', (iso) => {
      const p = instantToZoned(z(iso), B);
      expect(instantToZoned(zonedToInstant(p, B), B)).toEqual({ ...p, second: 0 });
    });
  it('New York DST', () => {
    expect(zonedToInstant(local(2026, 3, 8, 2, 30), NY).toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(instantToZoned(z('2026-03-08T07:30:00Z'), NY)).toMatchObject({ hour: 3, minute: 30 });
    expect(zonedToInstant(local(2026, 11, 1, 1, 30), NY).toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });
  it('Kolkata', () => {
    expect(zonedToInstant(local(2026, 6, 1, 12, 0), 'Asia/Kolkata').toISOString()).toBe('2026-06-01T06:30:00.000Z');
  });
});

describe('addDays', () => {
  it('keeps wall clock over spring DST', () => {
    const r = addDays(zonedToInstant(local(2026, 3, 28, 12, 0), B), 1, B);
    expect(r.toISOString()).toBe('2026-03-29T10:00:00.000Z');
  });
  it('keeps wall clock over fall DST', () => {
    const r = addDays(zonedToInstant(local(2026, 10, 24, 12, 0), B), 1, B);
    expect(instantToZoned(r, B)).toMatchObject({ day: 25, hour: 12, minute: 0 });
  });
});

describe('ranges', () => {
  const r = (a: string, b: string) => ({ startsAt: z(`2026-07-12T${a}:00Z`), endsAt: z(`2026-07-12T${b}:00Z`) });
  it('overlap rules', () => {
    expect(rangesOverlap(r('10:00', '12:00'), r('12:00', '14:00'))).toBe(false);
    expect(rangesOverlap(r('10:00', '12:01'), r('12:00', '14:00'))).toBe(true);
    expect(rangesOverlap(r('10:00', '14:00'), r('11:00', '12:00'))).toBe(true);
    expect(rangesOverlap(r('10:00', '12:00'), r('10:00', '12:00'))).toBe(true);
  });
  it('isValidRange', () => {
    expect(isValidRange(r('10:00', '11:00'))).toBe(true);
    expect(isValidRange(r('10:00', '10:00'))).toBe(false);
    expect(isValidRange(r('11:00', '10:00'))).toBe(false);
  });
});

describe('derivePhase', () => {
  const event = { startsAt: z('2026-07-12T08:00:00Z'), endsAt: z('2026-07-12T18:00:00Z') };
  const s = (a: string, b: string) => ({ startsAt: z(`2026-07-12T${a}:00Z`), endsAt: z(`2026-07-12T${b}:00Z`) });
  it('phases', () => {
    expect(derivePhase(s('06:00', '07:00'), event)).toBe(PHASE.SETUP);
    expect(derivePhase(s('09:00', '10:00'), event)).toBe(PHASE.EVENT);
    expect(derivePhase(s('18:00', '19:00'), event)).toBe(PHASE.TEARDOWN);
    expect(derivePhase(s('08:00', '09:00'), event)).toBe(PHASE.EVENT);
    expect(derivePhase(s('07:00', '19:00'), event)).toBe(PHASE.SETUP);
  });
});

describe('format', () => {
  const at = (h: number, m: number) => zonedToInstant(local(2026, 7, 12, h, m), B);
  it('formats German 24h', () => {
    const i = at(14, 30);
    expect(formatDate(i, B, 'de')).toBe('12.07.2026');
    expect(formatTime(i, B, 'de')).toBe('14:30');
    expect(formatDateTime(i, B, 'de')).toBe('12.07.2026 14:30');
  });
  it('formats English day-first 24h without comma', () => {
    const i = at(14, 30);
    expect(formatDate(i, B, 'en')).toBe('12/07/2026');
    expect(formatTime(i, B, 'en')).toBe('14:30');
    expect(formatDateTime(i, B, 'en')).toBe('12/07/2026 14:30');
  });
  it.each(['de', 'en'] as const)('no AM/PM, midnight is 00:30 (%s)', (locale) => {
    const i = at(0, 30);
    expect(formatTime(i, B, locale)).toBe('00:30');
    expect(formatTime(i, B, locale)).not.toMatch(/AM|PM/i);
  });
  it('midnight crossing', () => {
    const i = new Date(at(23, 30).getTime() + 3600_000);
    expect(formatDateTime(i, B, 'de')).toBe('13.07.2026 00:30');
    expect(formatDateTime(i, B, 'en')).toBe('13/07/2026 00:30');
  });
});

describe('types', () => {
  it('SupportedZone and Phase', () => {
    expectTypeOf<SupportedZone>().toEqualTypeOf<'Europe/Berlin'>();
    expectTypeOf<Phase>().toEqualTypeOf<'setup' | 'event' | 'teardown'>();
    expect(DEFAULT_ZONE).toBe('Europe/Berlin');
    expect(objectValues(PHASE)).toEqual(['setup', 'event', 'teardown']);
  });
});
