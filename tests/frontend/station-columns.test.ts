import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import DayOverview from '~/components/DayOverview.vue';
import StationColumns from '~/components/StationColumns.vue';
import type { ShiftDto, StationDto } from '~/composables/api-types';
import { buildDays, layoutStationColumns, stationNav, stationScrollTarget } from '~/utils/day-overview';

const ZONE = 'Europe/Berlin';
const event = { id: 'e1', name: 'E', timezone: ZONE, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' } as never; // 10.-12.07.
const shift = (id: string, stationId: string, start: string, end: string, count = 0, phase: ShiftDto['phase'] = 'event'): ShiftDto => ({ id, stationId, startsAt: start, endsAt: end, capacity: 3, count, phase });
const station = (id: string, name: string): StationDto => ({ id, name, location: null, description: null });
const stations = [station('s1', 'Bar'), station('s2', 'Kasse'), station('s3', 'Leer')];

const shifts = [
  shift('a', 's1', '2026-07-10T07:00:00.000Z', '2026-07-10T11:00:00.000Z', 2),
  shift('b', 's1', '2026-07-10T09:00:00.000Z', '2026-07-10T12:00:00.000Z', 3), // overlaps a: second lane
  shift('c', 's2', '2026-07-10T07:00:00.000Z', '2026-07-10T09:00:00.000Z'),
  shift('night', 's2', '2026-07-10T20:00:00.000Z', '2026-07-11T01:00:00.000Z'), // ends 03:00 next day
  shift('setup', 's1', '2026-07-09T08:00:00.000Z', '2026-07-09T10:00:00.000Z', 0, 'setup'),
  shift('down', 's1', '2026-07-12T22:00:00.000Z', '2026-07-12T23:00:00.000Z', 0, 'teardown'), // 13.07. 00:00
];

vi.stubGlobal('useI18n', () => ({ locale: ref('de') }));
// The mock returns the key (plus the params), so the tests do not depend on the wording of the locale files.
const $t = (k: string, p?: Record<string, unknown>) => k + (p ? ` ${JSON.stringify(p)}` : '');
const global = { mocks: { $t } };

const days = buildDays(event, shifts);
const dayOf = (date: string) => days.find(d => d.date === date)!;
const columns = (date: string) => mount(StationColumns, { props: { event, day: dayOf(date), stations }, global });

describe('StationColumns', () => {
  it('renders columns only for stations with a shift that day, in name order', () => {
    const w = columns('2026-07-10');
    expect(w.findAll('[data-test="station"]').map(s => s.attributes('data-station'))).toEqual(['s1', 's2']);
  });
  it('shows people and needed numbers, marks the count missing or reached, and the phase pill only for setup and teardown', () => {
    const w = columns('2026-07-10');
    const [a, b] = w.findAll('[data-test="shift"]');
    expect(a!.get('[data-test="fill-assigned"]').text()).toBe('2');
    expect(a!.get('[data-test="fill-required"]').text()).toBe('3');
    expect(a!.get('[data-test="fill"]').classes()).toContain('missing');
    expect(b!.get('[data-test="fill-assigned"]').text()).toBe('3');
    expect(b!.get('[data-test="fill-required"]').text()).toBe('3');
    expect(b!.get('[data-test="fill"]').classes()).toContain('reached');
    expect(w.find('[data-test="shift-label"]').exists()).toBe(false);
    expect(columns('2026-07-09').get('[data-test="shift-label"]').text()).toBe('days.phase.setup');
  });
  it('shows the time range and a date hint when the shift ends on another day', () => {
    const w = columns('2026-07-10');
    const night = w.findAll('[data-test="shift"]').find(s => s.text().includes('22:00'))!;
    expect(night.text()).toContain('22:00–03:00');
    expect(night.get('[data-test="shift-end-date"]').text()).toContain('11.07.');
    expect(w.findAll('[data-test="shift-end-date"]')).toHaveLength(1);
  });
  it('places cells exactly as layoutStationColumns says (row line = row index + 1 inside the list)', () => {
    const w = columns('2026-07-10');
    const { columns: cols, rows } = layoutStationColumns(dayOf('2026-07-10').shifts, stations, ZONE);
    const rendered = w.findAll('[data-test="station"]');
    expect(rendered).toHaveLength(cols.length);
    cols.forEach((col, ci) => {
      const cells = rendered[ci]!.findAll('[data-test="shift-cell"]');
      expect(cells.map(c => c.attributes('style'))).toEqual(col.items.map(i =>
        expect.stringContaining(`grid-row: ${i.rowStart + 1} / ${i.rowEnd + 1}; grid-column: ${i.lane + 1} / span ${i.laneSpan}`)));
      expect(rendered[ci]!.attributes('style')).toContain(`repeat(${col.lanes}, minmax(0, 1fr))`);
    });
    expect(cols[0]!.lanes).toBe(2);
    expect(w.get('[data-test="track"]').attributes('style')).toContain(`auto repeat(${rows.total}, auto) auto`);
  });
  it('uses the extra row when a shift reaches past midnight', () => {
    const late = mount(StationColumns, { props: { event, day: buildDays(event, [shift('l', 's1', '2026-07-10T20:00:00.000Z', '2026-07-11T00:30:00.000Z')]).find(d => d.date === '2026-07-10')!, stations }, global });
    expect(late.get('[data-test="track"]').attributes('style')).toContain('auto repeat(97, auto) auto');
  });
  it('emits edit for a card and add with day and station for "+ Schicht"', async () => {
    const w = columns('2026-07-10');
    await w.findAll('[data-test="shift"]')[0]!.trigger('click');
    await w.findAll('[data-test="add-shift"]')[1]!.trigger('click');
    expect(w.emitted('edit')).toEqual([['a']]);
    expect(w.emitted('add')).toEqual([['2026-07-10', 's2', undefined]]); // s2's latest shift ends next day: no proposal
  });
  it('proposes no start time when the station has a shift past midnight', async () => {
    const w = columns('2026-07-10');
    await w.findAll('[data-test="add-shift"]')[0]!.trigger('click');
    expect(w.emitted('add')).toEqual([['2026-07-10', 's1', '14:00']]);
  });
  it('shows an empty state with an add button on a day without shifts', async () => {
    const w = columns('2026-07-11');
    expect(w.find('[data-test="station"]').exists()).toBe(false);
    expect(w.get('[data-test="empty"]').text()).toContain('days.emptyDay');
    await w.get('[data-test="add-shift-empty"]').trigger('click');
    expect(w.emitted('add')).toEqual([['2026-07-11']]);
  });
});

describe('DayOverview', () => {
  const render = () => mount(DayOverview, { props: { event, shifts, stations }, global: { ...global, stubs: { StationColumns: true } } });
  // The default day is the first day (today is outside the event)
  it('selects a day from the strip, numbers all days and marks the current one', async () => {
    const w = render();
    const entries = w.findAll('[data-test="strip-day"]');
    expect(entries).toHaveLength(5); // setup day, 3 event days, teardown day
    expect(entries[0]!.attributes('aria-current')).toBe('date');
    await entries[2]!.trigger('click');
    const after = w.findAll('[data-test="strip-day"]');
    expect(after.map(e => e.attributes('aria-current'))).toEqual([undefined, undefined, 'date', undefined, undefined]);
    expect(w.findAll('[data-test="strip-day"]')[2]!.text()).toContain('days.dayNumber');
  });
  it('shows "+ Aufbau" at the first day and a previous button only after switching', async () => {
    const w = render();
    expect(w.get('[data-test="add-setup"]').text()).toBe('days.addSetup');
    expect(w.find('[data-test="previous"]').exists()).toBe(false);
    expect(w.get('[data-test="day-label"]').text()).toBe('days.phase.setup');
    await w.get('[data-test="add-setup"]').trigger('click');
    expect(w.emitted('add')).toEqual([['2026-07-08']]);
    await w.get('[data-test="next"]').trigger('click');
    expect(w.find('[data-test="previous"]').exists()).toBe(true);
    expect(w.find('[data-test="day-label"]').exists()).toBe(false);
  });
  it('shows "+ Abbau" at the last day (the teardown day after the event) and adds the day after it', async () => {
    const w = render();
    for (let i = 0; i < 4; i++) {
      await w.get('[data-test="next"]').trigger('click');
    }
    expect(w.find('[data-test="next"]').exists()).toBe(false);
    expect(w.get('[data-test="day-label"]').text()).toBe('days.phase.teardown');
    await w.get('[data-test="add-teardown"]').trigger('click');
    expect(w.emitted('add')).toEqual([['2026-07-14']]);
  });
  it('names the day buttons by the target day, without the date as visible text', async () => {
    const w = render();
    await w.get('[data-test="next"]').trigger('click'); // 10.07.
    const prev = w.get('[data-test="previous"]');
    const next = w.get('[data-test="next"]');
    expect(prev.text()).toBe('days.previous');
    expect(next.text()).toBe('days.next');
    expect(prev.attributes('aria-label')).toContain('days.previousLabel');
    expect(prev.attributes('aria-label')).toContain('09.07.');
    expect(next.attributes('aria-label')).toContain('days.nextLabel');
    expect(next.attributes('aria-label')).toContain('11.07.');
  });
  it('decides when station buttons show and where they stop', () => {
    expect(stationNav(0, 400, 400, 3).visible).toBe(false); // everything fits
    expect(stationNav(0, 400, 1200, 1).visible).toBe(false);
    expect(stationNav(0, 400, 1200, 3)).toEqual({ visible: true, canPrevious: false, canNext: true });
    expect(stationNav(400, 400, 1200, 3)).toEqual({ visible: true, canPrevious: true, canNext: true });
    expect(stationNav(800, 400, 1200, 3)).toEqual({ visible: true, canPrevious: true, canNext: false });
  });
  it('scrolls by one column and stays in range', () => {
    expect(stationScrollTarget(1, 0, 400, 1200, 3)).toBe(400);
    expect(stationScrollTarget(1, 400, 400, 1200, 3)).toBe(800);
    expect(stationScrollTarget(1, 800, 400, 1200, 3)).toBe(800);
    expect(stationScrollTarget(-1, 800, 400, 1200, 3)).toBe(400);
    expect(stationScrollTarget(-1, 0, 400, 1200, 3)).toBe(0);
    expect(stationScrollTarget(1, 0, 500, 1000, 4)).toBe(250); // columns narrower than the track: the end is the limit
  });
  it('shows the station buttons only when columns overflow, disables them at the ends and scrolls one column', async () => {
    const w = columns('2026-07-10'); // two stations
    expect(w.find('[data-test="station-next"]').exists()).toBe(false);
    const track = w.get('[data-test="track"]').element as HTMLElement;
    const scrollTo = vi.fn();
    track.scrollTo = scrollTo as never;
    let left = 0;
    Object.defineProperties(track, { clientWidth: { value: 400 }, scrollWidth: { value: 800 }, scrollLeft: { get: () => left } });
    await w.get('[data-test="track"]').trigger('scroll');
    expect(w.get('[data-test="station-previous"]').attributes('disabled')).toBeDefined();
    expect(w.get('[data-test="station-next"]').attributes('disabled')).toBeUndefined();
    await w.get('[data-test="station-next"]').trigger('click');
    expect(scrollTo).toHaveBeenCalledWith({ left: 400, behavior: 'smooth' });
    left = 400;
    await w.get('[data-test="track"]').trigger('scroll');
    expect(w.get('[data-test="station-next"]').attributes('disabled')).toBeDefined();
    await w.get('[data-test="station-previous"]').trigger('click');
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'smooth' });
  });
});
