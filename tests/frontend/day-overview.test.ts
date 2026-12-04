import { describe, expect, it } from 'vitest';
import type { ShiftDto, StationDto } from '~/composables/api-types';
import { buildDays, defaultDayIndex, fillStatus, indexFromScroll, layoutDay, layoutStationColumns, phaseLabelKey, proposedStartTime, shiftEndsOnOtherDay, shiftRows, shiftsOfDay, shiftTimes, toShiftItem } from '~/utils/day-overview';

const ZONE = 'Europe/Berlin';
const event = { id: 'e1', timezone: ZONE, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' }; // 10.-12.07.
const shift = (id: string, start: string, end: string, phase: ShiftDto['phase'] = 'event', stationId = 's1'): ShiftDto => ({ id, stationId, startsAt: start, endsAt: end, capacity: 3, count: 0, phase });
const station = (id: string, name: string): StationDto => ({ id, name, location: null, description: null });

const shifts = [
  shift('a', '2026-07-10T07:00:00.000Z', '2026-07-10T11:00:00.000Z'),
  shift('setup', '2026-07-09T08:00:00.000Z', '2026-07-09T10:00:00.000Z', 'setup'),
];

describe('day overview helpers', () => {
  const days = buildDays(event, shifts);
  it('selects today if it is a day, else the first day', () => {
    expect(days.map(d => d.date)).toEqual(['2026-07-09', '2026-07-10', '2026-07-11', '2026-07-12']);
    expect(days[0]!.shifts.map(s => s.id)).toEqual(['setup']);
    expect(defaultDayIndex(days, new Date('2026-07-11T10:00:00Z'), ZONE)).toBe(2);
    expect(defaultDayIndex(days, new Date('2026-07-10T22:30:00Z'), ZONE)).toBe(2); // already the 11th in Berlin
    expect(defaultDayIndex(days, new Date('2026-08-01T10:00:00Z'), ZONE)).toBe(0);
  });
  it('labels only setup and teardown', () => {
    expect(phaseLabelKey('setup')).toBe('setup');
    expect(phaseLabelKey('teardown')).toBe('teardown');
    expect(phaseLabelKey('event')).toBeNull();
    expect(phaseLabelKey(undefined)).toBeNull();
  });
  it('shows 24 h times in the event zone, midnight end as 24:00', () => {
    expect(shiftTimes(shifts[0]!, ZONE)).toBe('09:00–13:00');
    expect(shiftTimes(shift('x', '2026-07-10T22:00:00.000Z', '2026-07-11T22:00:00.000Z'), ZONE)).toBe('00:00–24:00');
  });
  it('knows whether a shift ends on another day than it starts', () => {
    expect(shiftEndsOnOtherDay(shift('x', '2026-07-10T20:00:00.000Z', '2026-07-11T00:00:00.000Z'), ZONE)).toBe(true);
    expect(shiftEndsOnOtherDay(shift('x', '2026-07-10T20:00:00.000Z', '2026-07-10T22:00:00.000Z'), ZONE)).toBe(false); // ends 24:00
    expect(shiftEndsOnOtherDay(shifts[0]!, ZONE)).toBe(false);
  });
  it('maps a scroll position to a column index within bounds', () => {
    expect(indexFromScroll(0, 400, 4)).toBe(0);
    expect(indexFromScroll(790, 400, 4)).toBe(2);
    expect(indexFromScroll(9999, 400, 4)).toBe(3);
    expect(indexFromScroll(10, 0, 4)).toBe(0);
  });
  it('lists a shift only on its start day', () => {
    const night = toShiftItem(shift('n', '2026-07-10T20:00:00.000Z', '2026-07-11T02:00:00.000Z')); // 22:00 to 04:00
    expect(shiftsOfDay([night], '2026-07-10', ZONE)).toHaveLength(1);
    expect(shiftsOfDay([night], '2026-07-11', ZONE)).toHaveLength(0);
  });
});

describe('fillStatus', () => {
  it('has the count as label and the level by fill ratio', () => {
    expect(fillStatus(0, 3)).toEqual({ label: '0/3', level: 'free' });
    expect(fillStatus(2, 3)).toEqual({ label: '2/3', level: 'free' });
    expect(fillStatus(3, 4)).toEqual({ label: '3/4', level: 'almost' });
    expect(fillStatus(3, 3)).toEqual({ label: '3/3', level: 'full' });
    expect(fillStatus(4, 3).level).toBe('full');
  });
});

const at = (start: string, end: string) => ({ startsAt: new Date(start), endsAt: new Date(end) });
// 07-10 local Berlin = UTC+2
const t = (h: number, m = 0) => `2026-07-10T${String(h - 2).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

describe('shiftRows', () => {
  it('maps 09:00 to 13:30 to rows 36 to 54', () => {
    expect(shiftRows(at(t(9), t(13, 30)), ZONE)).toEqual({ rowStart: 36, rowEnd: 54, endsAfterMidnight: false });
  });
  it('rounds the start down and the end up, at least one row', () => {
    expect(shiftRows(at(t(9, 10), t(9, 20)), ZONE)).toMatchObject({ rowStart: 36, rowEnd: 38 });
    expect(shiftRows(at(t(9, 10), t(9, 14)), ZONE)).toMatchObject({ rowStart: 36, rowEnd: 37 });
    expect(shiftRows(at(t(9), t(9)), ZONE)).toMatchObject({ rowStart: 36, rowEnd: 37 });
  });
  it('lets an end after midnight reach into the extra row 97 and flags it; a midnight end stops at row 96', () => {
    expect(shiftRows(at(t(22), '2026-07-11T01:00:00.000Z'), ZONE)).toEqual({ rowStart: 88, rowEnd: 97, endsAfterMidnight: true });
    expect(shiftRows(at(t(22), '2026-07-10T22:00:00.000Z'), ZONE)).toEqual({ rowStart: 88, rowEnd: 96, endsAfterMidnight: false });
  });
});

describe('layoutDay', () => {
  const lanes = (items: ReturnType<typeof layoutDay>['items']) => items.map(i => [i.lane, i.laneSpan]);
  it('gives non-overlapping shifts one lane and the full width', () => {
    const r = layoutDay([at(t(9), t(12)), at(t(12), t(14))], ZONE);
    expect(r.lanes).toBe(1);
    expect(lanes(r.items)).toEqual([[0, 1], [0, 1]]);
  });
  it('puts overlapping shifts in lanes 0 and 1; a later one reuses lane 0', () => {
    const r = layoutDay([at(t(9), t(12)), at(t(10), t(13)), at(t(12), t(14))], ZONE);
    expect(r.lanes).toBe(2);
    expect(r.items.map(i => i.lane)).toEqual([0, 1, 0]);
  });
  it('expands a shift over free lanes to its right', () => {
    const r = layoutDay([at(t(9), t(12)), at(t(10), t(11)), at(t(12), t(14))], ZONE);
    expect(lanes(r.items)).toEqual([[0, 1], [1, 1], [0, 2]]);
  });
});

describe('layoutStationColumns', () => {
  const stations = [station('s1', 'Zelt'), station('s2', 'bar'), station('s3', 'Kasse')];
  const item = (id: string, stationId: string, start: string, end: string) => toShiftItem(shift(id, start, end, 'event', stationId));
  const layout = (list: ReturnType<typeof item>[]) => layoutStationColumns(list, stations, ZONE);

  it('leaves out stations without a shift and orders by name, ignoring case', () => {
    const r = layout([item('a', 's1', t(9), t(12)), item('b', 's2', t(9), t(12))]);
    expect(r.columns.map(c => c.station.name)).toEqual(['bar', 'Zelt']);
  });
  it('gives overlapping shifts of one station two lanes, other stations stay without lanes', () => {
    const r = layout([item('a', 's1', t(9), t(12)), item('b', 's1', t(10), t(13)), item('c', 's2', t(10), t(13))]);
    const zelt = r.columns.find(c => c.station.id === 's1')!;
    const bar = r.columns.find(c => c.station.id === 's2')!;
    expect(zelt.lanes).toBe(2);
    expect(zelt.items.map(i => i.lane)).toEqual([0, 1]);
    expect(bar.lanes).toBe(1);
    expect(bar.items[0]).toMatchObject({ lane: 0, laneSpan: 1 });
  });
  it('puts the same start time in the same row across stations', () => {
    const r = layout([item('a', 's1', t(9), t(12)), item('b', 's2', t(9), t(10))]);
    expect(r.columns.map(c => c.items[0]!.rowStart)).toEqual([36, 36]);
  });
  it('shares no lane between touching shifts of one station', () => {
    const r = layout([item('a', 's1', t(9), t(12)), item('b', 's1', t(12), t(14))]);
    expect(r.columns[0]!.lanes).toBe(1);
  });
  it('reaches row 97 for a shift 22:00 to 02:00 and flags the extra row', () => {
    const r = layout([item('a', 's1', t(22), '2026-07-11T00:00:00.000Z')]);
    expect(r.columns[0]!.items[0]).toMatchObject({ rowStart: 88, rowEnd: 97, endsAfterMidnight: true });
    expect(r.rows).toEqual({ total: 97, afterMidnightUsed: true });
  });
  it('stops a 24:00 end at row 96 without the extra row', () => {
    const r = layout([item('a', 's1', t(22), '2026-07-10T22:00:00.000Z')]);
    expect(r.columns[0]!.items[0]).toMatchObject({ rowEnd: 96, endsAfterMidnight: false });
    expect(r.rows).toEqual({ total: 96, afterMidnightUsed: false });
  });
  it('ignores a shift of an unknown station and handles an empty day', () => {
    expect(layout([item('a', 'gone', t(9), t(12))]).columns).toEqual([]);
    expect(layout([]).rows).toEqual({ total: 96, afterMidnightUsed: false });
  });
});

describe('proposedStartTime', () => {
  const day = '2026-07-10';
  it('is the latest end of the station on that day', () => {
    const list = [
      shift('a', '2026-07-10T07:00:00.000Z', '2026-07-10T11:00:00.000Z'), // ends 13:00
      shift('b', '2026-07-10T11:00:00.000Z', '2026-07-10T13:30:00.000Z'), // ends 15:30
      shift('o', '2026-07-10T14:00:00.000Z', '2026-07-10T18:00:00.000Z', 'event', 's2'), // other station
    ];
    expect(proposedStartTime(list, 's1', day, ZONE)).toBe('15:30');
  });
  it('is null without a shift of the station that day', () => {
    expect(proposedStartTime([shift('a', '2026-07-10T07:00:00.000Z', '2026-07-10T11:00:00.000Z')], 's1', '2026-07-11', ZONE)).toBeNull();
    expect(proposedStartTime([], 's1', day, ZONE)).toBeNull();
  });
  it('is null when the latest shift ends on the next day or at 24:00', () => {
    expect(proposedStartTime([shift('n', '2026-07-10T20:00:00.000Z', '2026-07-11T01:00:00.000Z')], 's1', day, ZONE)).toBeNull();
    expect(proposedStartTime([shift('m', '2026-07-10T20:00:00.000Z', '2026-07-10T22:00:00.000Z')], 's1', day, ZONE)).toBeNull();
  });
});
