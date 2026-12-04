import { describe, expect, it } from 'vitest';
import type { ShiftDto, StationDto } from '~/composables/api-types';
import { groupOwnShifts, groupShiftsByStation, nextOwnShift, shiftCardState, switchSource } from '~/utils/helper-plan';

const ZONE = 'Europe/Berlin';
const shift = (id: string, start: string, end: string, count = 0, capacity = 3, stationId = 's1'): ShiftDto => ({ id, stationId, startsAt: start, endsAt: end, count, capacity, phase: 'event' });
const station = (id: string, name: string): StationDto => ({ id, name, location: null, description: null });
const NOW = new Date('2026-07-10T06:00:00Z');

describe('shift card state', () => {
  const own1 = shift('own1', '2026-07-10T08:00:00Z', '2026-07-10T10:00:00Z');
  const own2 = shift('own2', '2026-07-10T10:00:00Z', '2026-07-10T12:00:00Z');
  const base = [own1, own2];
  const state = (s: ShiftDto, extra: ShiftDto[] = [], opts: { mine?: string[], now?: Date, eventStatus?: 'ongoing' | 'archived' | 'concept' } = {}) =>
    shiftCardState(s, { mine: opts.mine ?? ['own1', 'own2'], shifts: [...base, s, ...extra], now: opts.now ?? NOW, eventStatus: opts.eventStatus ?? 'ongoing' });

  it('plain sign-up when nothing overlaps, touching ends included', () => {
    const touching = shift('t', '2026-07-10T12:00:00Z', '2026-07-10T14:00:00Z');
    const r = state(touching);
    expect(r.overlapsOwn).toEqual([]);
    expect(r.action).toBe('signUp');
    expect(r.filled).toEqual({ count: 0, capacity: 3, full: false });
  });
  it('own shift can be signed out, and does not overlap itself', () => {
    const r = state(own1);
    expect(r.mine).toBe(true);
    expect(r.overlapsOwn).toEqual([]);
    expect(r.action).toBe('signOut');
  });
  it('exactly one overlap offers a switch, two block', () => {
    const one = shift('one', '2026-07-10T09:00:00Z', '2026-07-10T10:00:00Z');
    const r1 = state(one);
    expect(r1.action).toBe('switch');
    expect(switchSource(r1.overlapsOwn)?.id).toBe('own1');
    const two = shift('two', '2026-07-10T09:00:00Z', '2026-07-10T11:00:00Z');
    const r2 = state(two);
    expect(r2.overlapsOwn.map(s => s.id)).toEqual(['own1', 'own2']);
    expect(r2.action).toBe('blocked');
    expect(switchSource(r2.overlapsOwn)).toBeNull();
    expect(switchSource([])).toBeNull();
  });
  it('a full shift is full, also when it would be a switch or blocked', () => {
    expect(state(shift('f', '2026-07-10T14:00:00Z', '2026-07-10T15:00:00Z', 3)).action).toBe('full');
    expect(state(shift('f1', '2026-07-10T09:00:00Z', '2026-07-10T10:00:00Z', 3)).action).toBe('full');
    const r = state(shift('f2', '2026-07-10T09:00:00Z', '2026-07-10T11:00:00Z', 3));
    expect(r.action).toBe('full');
    expect(r.filled.full).toBe(true);
  });
  it('started shifts have no action, own ones too; the start instant counts as started', () => {
    const open = shift('o', '2026-07-10T14:00:00Z', '2026-07-10T15:00:00Z');
    expect(state(open, [], { now: new Date('2026-07-10T14:00:00Z') })).toMatchObject({ started: true, action: 'none' });
    expect(state(open, [], { now: new Date('2026-07-10T13:59:59Z') })).toMatchObject({ started: false, action: 'signUp' });
    const r = state(own1, [], { now: new Date('2026-07-10T09:00:00Z') });
    expect(r).toMatchObject({ mine: true, started: true, action: 'none' });
  });
  it('no action in an archived or concept event', () => {
    const open = shift('o', '2026-07-10T14:00:00Z', '2026-07-10T15:00:00Z');
    expect(state(open, [], { eventStatus: 'archived' }).action).toBe('none');
    expect(state(own1, [], { eventStatus: 'archived' }).action).toBe('none');
    expect(state(open, [], { eventStatus: 'concept' }).action).toBe('none');
  });
});

describe('own shifts', () => {
  const past = shift('past', '2026-07-10T06:00:00Z', '2026-07-10T08:00:00Z');
  const running = shift('running', '2026-07-10T08:00:00Z', '2026-07-10T12:00:00Z');
  const later = shift('later', '2026-07-10T14:00:00Z', '2026-07-10T16:00:00Z');
  const other = shift('other', '2026-07-10T09:00:00Z', '2026-07-10T10:00:00Z');
  const all = [later, other, past, running];
  const mine = ['past', 'running', 'later'];
  const now = new Date('2026-07-10T09:00:00Z');

  it('finds the next own shift, a running one included, and none when all are over', () => {
    expect(nextOwnShift(all, mine, now)?.id).toBe('running');
    expect(nextOwnShift(all, mine, new Date('2026-07-10T12:00:00Z'))?.id).toBe('later');
    expect(nextOwnShift(all, mine, new Date('2026-07-11T00:00:00Z'))).toBeNull();
    expect(nextOwnShift(all, [], now)).toBeNull();
  });
  it('splits upcoming ascending and past descending and marks the next one', () => {
    const g = groupOwnShifts(all, mine, new Date('2026-07-10T12:00:00Z'), ZONE);
    expect(g.upcoming.flatMap(d => d.items.map(i => [i.shift.id, i.next]))).toEqual([['later', true]]);
    expect(g.past.flatMap(d => d.items.map(i => i.shift.id))).toEqual(['running', 'past']);
    const g2 = groupOwnShifts(all, mine, now, ZONE);
    expect(g2.upcoming[0]!.items.map(i => [i.shift.id, i.next])).toEqual([['running', true], ['later', false]]);
    expect(g2.past[0]!.items.map(i => i.shift.id)).toEqual(['past']);
  });
  it('groups by start day in Berlin; a shift across midnight stays on its start day', () => {
    const late = shift('late', '2026-07-10T21:00:00Z', '2026-07-10T23:00:00Z'); // 23:00-01:00 Berlin
    const early = shift('early', '2026-07-10T22:30:00Z', '2026-07-11T00:00:00Z'); // 11.07. 00:30 Berlin
    const g = groupOwnShifts([late, early], ['late', 'early'], NOW, ZONE);
    expect(g.upcoming.map(d => [d.date, d.items.map(i => i.shift.id)])).toEqual([['2026-07-10', ['late']], ['2026-07-11', ['early']]]);
  });
  it('empty input gives empty output', () => {
    expect(groupOwnShifts([], [], NOW, ZONE)).toEqual({ upcoming: [], past: [] });
  });
});

describe('shifts by station for one day', () => {
  const stations = [station('s2', 'Bar'), station('s1', 'Check-in'), station('s3', 'Zelt')];
  it('hides stations without a shift that day and keeps the order', () => {
    const shifts = [
      shift('c2', '2026-07-10T10:00:00Z', '2026-07-10T12:00:00Z', 0, 3, 's1'),
      shift('c1', '2026-07-10T07:00:00Z', '2026-07-10T09:00:00Z', 0, 3, 's1'),
      shift('b', '2026-07-10T08:00:00Z', '2026-07-10T10:00:00Z', 0, 3, 's2'),
      shift('z', '2026-07-11T08:00:00Z', '2026-07-11T10:00:00Z', 0, 3, 's3'),
    ];
    const g = groupShiftsByStation(shifts, stations, '2026-07-10', ZONE);
    expect(g.map(x => [x.station.name, x.shifts.map(s => s.id)])).toEqual([['Bar', ['b']], ['Check-in', ['c1', 'c2']]]);
  });
  it('puts a shift across midnight on its start day only, in the event zone', () => {
    const night = shift('n', '2026-07-10T21:00:00Z', '2026-07-10T23:00:00Z'); // 10.07. 23:00 Berlin
    expect(groupShiftsByStation([night], stations, '2026-07-10', ZONE)[0]!.shifts).toHaveLength(1);
    expect(groupShiftsByStation([night], stations, '2026-07-11', ZONE)).toEqual([]);
  });
  it('empty input gives empty output', () => {
    expect(groupShiftsByStation([], [], '2026-07-10', ZONE)).toEqual([]);
    expect(groupShiftsByStation([], stations, '2026-07-10', ZONE)).toEqual([]);
  });
});
