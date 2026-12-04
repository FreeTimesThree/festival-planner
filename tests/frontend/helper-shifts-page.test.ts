import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HelperShiftsPage from '~/pages/helper/events/[eventId]/shifts.vue';
import type { HelperPlanDto, ShiftDto, StationDto } from '~/composables/api-types';
import { helperDayView } from '~/utils/helper-day-view';

const ZONE = 'Europe/Berlin';
// Event 10.-12.07.2026 (Berlin), all shifts on 10.07. in the future of `NOW`
const NOW = new Date('2026-07-01T10:00:00.000Z');
const shift = (id: string, stationId: string, start: string, end: string, count = 0, capacity = 3): ShiftDto => ({ id, stationId, startsAt: start, endsAt: end, capacity, count, phase: 'event' });
const station = (id: string, name: string, location: string | null = null, description: string | null = null): StationDto => ({ id, name, location, description });

function makePlan(over: Partial<HelperPlanDto> = {}, status: 'concept' | 'ongoing' | 'archived' = 'ongoing'): HelperPlanDto {
  return {
    event: { id: 'e1', name: 'Bike Fest', timezone: ZONE, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z', status, locales: ['de'], defaultLocale: 'de', isManager: false, isOwner: false },
    stations: [station('s1', 'Bar', 'Hall 1', 'Drinks'), station('s2', 'Kasse')],
    shifts: [
      shift('a', 's1', '2026-07-10T07:00:00.000Z', '2026-07-10T09:00:00.000Z', 1), // 09:00-11:00
      shift('b', 's2', '2026-07-10T08:00:00.000Z', '2026-07-10T10:00:00.000Z', 1), // overlaps a
      shift('c', 's2', '2026-07-10T12:00:00.000Z', '2026-07-10T14:00:00.000Z', 3), // full
      shift('d', 's1', '2026-07-10T15:00:00.000Z', '2026-07-10T17:00:00.000Z', 0),
    ],
    mine: [],
    mates: [],
    ...over,
  };
}

const plan = ref<HelperPlanDto | null>(null);
const planError = ref<{ code: string, conflict?: unknown } | null>(null);
const signUp = vi.fn();
const signOut = vi.fn();
const move = vi.fn();
const person = ref<{ name: string | null } | null>({ name: 'Anna' });
const shown = vi.fn();

const routeQuery = ref<Record<string, string>>({});
vi.stubGlobal('useRoute', () => ({ params: { eventId: 'e1' }, query: routeQuery.value }));
vi.stubGlobal('useI18n', () => ({ locale: ref('de') }));
vi.stubGlobal('useHelperPlan', () => ({ plan, loading: ref(false), error: planError, reload: vi.fn(), signUp, signOut, move, dispose: vi.fn() }));
vi.stubGlobal('useSession', () => ({ person }));
vi.stubGlobal('useNameDialog', () => ({ open: ref(false), show: shown, hide: vi.fn(), saved: vi.fn() }));

const $t = (k: string, p?: Record<string, unknown>) => k + (p ? ` ${JSON.stringify(p)}` : '');
const render = () => mount(HelperShiftsPage, { global: { mocks: { $t } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signUp.mockReset().mockResolvedValue(true);
  signOut.mockReset().mockResolvedValue(true);
  move.mockReset().mockResolvedValue(true);
  shown.mockReset();
  planError.value = null;
  routeQuery.value = {};
  person.value = { name: 'Anna' };
  plan.value = makePlan();
});

// The day strip starts on the first day, 10.07.
describe('helper shifts page', () => {
  it('renders the stations of the day with their shifts, times and fill status as text', () => {
    const w = render();
    expect(w.findAll('[data-test="station"]').map(s => s.attributes('data-station'))).toEqual(['s1', 's2']);
    expect(w.text()).toContain('Hall 1');
    expect(w.text()).toContain('Drinks');
    const cards = w.findAll('[data-test="card"]');
    expect(cards).toHaveLength(4);
    expect(cards[0]!.get('[data-test="time"]').text()).toBe('09:00–11:00');
    expect(cards[0]!.get('[data-test="fill"]').text()).toBe('1/3');
    const full = w.get('[data-shift="c"]');
    expect(full.get('[data-test="fill"]').text()).toContain('3/3');
    expect(full.get('[data-test="fill"]').text()).toContain('helper.full');
    expect(full.find('button').exists()).toBe(false);
  });

  it('offers sign up, then sign out for an own shift, with no confirmation', async () => {
    const w = render();
    await w.get('[data-shift="d"] [data-test="sign-up"]').trigger('click');
    expect(signUp).toHaveBeenCalledWith('d');
    plan.value = makePlan({ mine: ['d'] });
    await flushPromises();
    expect(w.find('[data-shift="d"] [data-test="own"]').exists()).toBe(true);
    await w.get('[data-shift="d"] [data-test="sign-out"]').trigger('click');
    expect(signOut).toHaveBeenCalledWith('d');
  });

  it('offers a switch that names the shift left, and calls move(from, to)', async () => {
    plan.value = makePlan({ mine: ['a'] });
    const w = render();
    const button = w.get('[data-shift="b"] [data-test="switch"]');
    expect(button.text()).toContain('"station":"Bar"');
    expect(button.text()).toContain('09:00–11:00');
    await button.trigger('click');
    expect(move).toHaveBeenCalledWith('a', 'b');
  });

  it('shows the hint and no button when two own shifts overlap, and nothing for a started shift', () => {
    plan.value = makePlan({
      shifts: [...makePlan().shifts, shift('e', 's1', '2026-07-10T08:30:00.000Z', '2026-07-10T09:30:00.000Z')],
      mine: ['a', 'b'],
    });
    const w = render();
    expect(w.find('[data-shift="e"] [data-test="blocked"]').exists()).toBe(true);
    expect(w.find('[data-shift="e"] button').exists()).toBe(false);
    vi.setSystemTime(new Date('2026-07-10T07:30:00.000Z'));
    const later = render();
    expect(later.find('[data-shift="a"] button').exists()).toBe(false);
  });

  it('opens the name form first when the person has no name, and continues after saving', async () => {
    person.value = { name: null };
    const w = render();
    await w.get('[data-shift="d"] [data-test="sign-up"]').trigger('click');
    expect(signUp).not.toHaveBeenCalled();
    expect(shown).toHaveBeenCalledTimes(1);
    const continueAfterSave = shown.mock.calls[0]![0] as () => Promise<void>;
    person.value = { name: 'Anna' };
    await continueAfterSave();
    expect(signUp).toHaveBeenCalledWith('d');
  });

  it('treats a name_required answer like a missing name', async () => {
    signUp.mockImplementationOnce(() => {
      planError.value = { code: 'name_required' };
      return Promise.resolve(false);
    });
    const w = render();
    await w.get('[data-shift="d"] [data-test="sign-up"]').trigger('click');
    await flushPromises();
    expect(shown).toHaveBeenCalledTimes(1);
    expect(w.find('[data-test="action-error"]').exists()).toBe(false);
  });

  it('shows the refusal message, adds the conflict for overlap and drops it on another day', async () => {
    signUp.mockImplementationOnce(() => {
      planError.value = { code: 'overlap', conflict: { shiftId: 'a', stationId: 's1', stationName: 'Bar', startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T09:00:00.000Z' } };
      return Promise.resolve(false);
    });
    const w = render();
    await w.get('[data-shift="d"] [data-test="sign-up"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-test="action-error"]').attributes('role')).toBe('alert');
    expect(w.text()).toContain('errors.overlap');
    expect(w.get('[data-test="conflict"]').text()).toContain('"station":"Bar"');
    expect(w.get('[data-test="conflict"]').text()).toContain('09:00–11:00');
    await w.findAll('[data-test="strip-day"]')[1]!.trigger('click');
    expect(w.find('[data-test="action-error"]').exists()).toBe(false);
  });

  it('starts on the day named by ?day= and ignores an unknown value', () => {
    routeQuery.value = { day: '2026-07-11' };
    expect(render().findAll('[data-test="strip-day"]')[1]!.attributes('aria-current')).toBeTruthy();
    routeQuery.value = { day: '2030-01-01' };
    expect(render().find('[data-shift="a"]').exists()).toBe(true);
  });

  it('shows only the notice for a concept event', () => {
    plan.value = makePlan({ stations: [], shifts: [] }, 'concept');
    const w = render();
    expect(w.get('[data-test="not-open"]').text()).toBe('helper.notOpen');
    expect(w.find('[data-test="card"]').exists()).toBe(false);
    expect(w.find('[data-test="strip"]').exists()).toBe(false);
  });

  it('shows archived data without any action button', () => {
    plan.value = makePlan({ mine: ['a'] }, 'archived');
    const w = render();
    expect(w.findAll('[data-test="card"]')).toHaveLength(4);
    expect(w.find('[data-shift] button').exists()).toBe(false);
  });

  it('shows the neutral error when the plan could not be loaded', () => {
    plan.value = null;
    planError.value = { code: 'not_found' };
    const w = render();
    expect(w.get('[data-test="error"]').text()).toBe('errors.not_found');
  });

  it('lists mates with names, the placeholder for an unnamed one, and never an id or email', () => {
    plan.value = makePlan({
      mine: ['a'],
      mates: [
        { shiftId: 'a', personId: 'p-secret-1', name: 'Bert' },
        { shiftId: 'a', personId: 'p-secret-2', name: null },
        { shiftId: 'zzz', personId: 'p-secret-3', name: 'Other' },
      ],
    });
    const w = render();
    const mates = w.get('[data-shift="a"] [data-test="mates"]');
    expect(mates.findAll('[data-test="mate"]').map(m => m.text())).toEqual(['Bert', 'helper.mateUnnamed']);
    expect(w.html()).not.toContain('p-secret');
    expect(w.html()).not.toContain('Other');
  });
});

describe('helperDayView', () => {
  it('dims only foreign cards that overlap an own shift', () => {
    const view = helperDayView(makePlan({ mine: ['a'] }), '2026-07-10', NOW);
    const cards = view.flatMap(s => s.cards);
    expect(cards.map(c => [c.shift.id, c.dimmed])).toEqual([['a', false], ['d', false], ['b', true], ['c', false]]);
  });
});
