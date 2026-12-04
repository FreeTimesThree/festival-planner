import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MyShiftsPage from '~/pages/helper/events/[eventId]/index.vue';
import HelperHome from '~/pages/helper/index.vue';
import EventList from '~/components/EventList.vue';
import type { EventDto, HelperPlanDto, ShiftDto } from '~/composables/api-types';
import { dayIndexForQuery, helperHomeRedirect } from '~/utils/helper-start';

const ZONE = 'Europe/Berlin';
const NOW = new Date('2026-07-10T08:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const shift = (id: string, stationId: string, start: string, end: string): ShiftDto => ({ id, stationId, startsAt: start, endsAt: end, capacity: 3, count: 1, phase: 'event' });

function makePlan(mine: string[], status: 'concept' | 'ongoing' | 'archived' = 'ongoing'): HelperPlanDto {
  return {
    event: { id: 'e1', name: 'Bike Fest', timezone: ZONE, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z', status, locales: ['de'], defaultLocale: 'de', isManager: false, isOwner: false },
    stations: [{ id: 's1', name: 'Bar', location: 'Hall 1', description: 'Drinks' }],
    shifts: [
      shift('past', 's1', '2026-07-10T05:00:00.000Z', '2026-07-10T06:00:00.000Z'),
      shift('run', 's1', '2026-07-10T07:00:00.000Z', '2026-07-10T09:00:00.000Z'),
      shift('next', 's1', '2026-07-10T10:00:00.000Z', '2026-07-10T12:00:00.000Z'),
      shift('later', 's1', '2026-07-11T10:00:00.000Z', '2026-07-11T12:00:00.000Z'),
      shift('other', 's1', '2026-07-11T14:00:00.000Z', '2026-07-11T16:00:00.000Z'),
    ],
    mine,
    mates: [
      { shiftId: 'next', personId: 'p-secret-1', name: 'Bert' },
      { shiftId: 'next', personId: 'p-secret-2', name: null },
    ],
  };
}

const plan = ref<HelperPlanDto | null>(null);
const planError = ref<{ code: string } | null>(null);
const signOut = vi.fn();
const person = ref<{ name: string | null } | null>({ name: 'Anna' });
const shown = vi.fn();
const $t = (k: string, p?: Record<string, unknown>) => k + (p ? ` ${JSON.stringify(p)}` : '');

vi.stubGlobal('useRoute', () => ({ params: { eventId: 'e1' } }));
vi.stubGlobal('useI18n', () => ({ locale: ref('de') }));
vi.stubGlobal('useHelperPlan', () => ({ plan, loading: ref(false), error: planError, reload: vi.fn(), signUp: vi.fn(), signOut, move: vi.fn(), dispose: vi.fn() }));
vi.stubGlobal('useSession', () => ({ person }));
vi.stubGlobal('useNameDialog', () => ({ open: ref(false), show: shown, hide: vi.fn(), saved: vi.fn() }));

const render = () => mount(MyShiftsPage, { global: { mocks: { $t }, stubs: { NuxtLink } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signOut.mockReset().mockResolvedValue(true);
  shown.mockReset();
  planError.value = null;
  person.value = { name: 'Anna' };
  plan.value = makePlan(['past', 'run', 'next', 'later']);
});

describe('my shifts page', () => {
  it('highlights the next shift with text and splits upcoming from past', () => {
    plan.value = makePlan(['past', 'next', 'later']);
    const w = render();
    const upcoming = w.get('[data-test="upcoming"]').findAll('[data-test="shift"]');
    expect(upcoming.map(s => s.attributes('data-shift'))).toEqual(['next', 'later']);
    expect(upcoming[0]!.get('[data-test="next-badge"]').text()).toBe('helper.nextShift');
    expect(upcoming[1]!.find('[data-test="next-badge"]').exists()).toBe(false);
    expect(w.get('[data-test="past"]').findAll('[data-test="shift"]').map(s => s.attributes('data-shift'))).toEqual(['past']);
    expect(upcoming[0]!.text()).toContain('Bar');
    expect(upcoming[0]!.text()).toContain('Hall 1');
    expect(upcoming[0]!.text()).toContain('Drinks');
    expect(upcoming[0]!.get('[data-test="time"]').text()).toBe('12:00–14:00');
    expect(upcoming[0]!.get('[data-test="day-link"]').attributes('href')).toBe('/helper/events/e1/shifts?day=2026-07-10');
    expect(upcoming[1]!.get('[data-test="day-link"]').attributes('href')).toBe('/helper/events/e1/shifts?day=2026-07-11');
  });

  it('lists mates with the placeholder for an unnamed one and no ids', () => {
    const w = render();
    const mates = w.get('[data-shift="next"] [data-test="mates"]');
    expect(mates.findAll('[data-test="mate"]').map(m => m.text())).toEqual(['Bert', 'helper.mateUnnamed']);
    expect(w.html()).not.toContain('p-secret');
  });

  it('shows a running shift as current without a sign-out button', () => {
    const w = render();
    const running = w.get('[data-shift="run"]');
    expect(running.get('[data-test="next-badge"]').text()).toBe('helper.runningShift');
    expect(running.find('[data-test="sign-out"]').exists()).toBe(false);
    expect(w.find('[data-shift="next"] [data-test="sign-out"]').exists()).toBe(true);
  });

  it('signs out of a future shift and shows a refusal as an alert', async () => {
    const w = render();
    await w.get('[data-shift="next"] [data-test="sign-out"]').trigger('click');
    expect(signOut).toHaveBeenCalledWith('next');
    expect(w.find('[data-test="action-error"]').exists()).toBe(false);
    signOut.mockImplementationOnce(() => {
      planError.value = { code: 'shift_started' };
      return Promise.resolve(false);
    });
    await w.get('[data-shift="next"] [data-test="sign-out"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-test="action-error"]').attributes('role')).toBe('alert');
    expect(w.text()).toContain('errors.shift_started');
  });

  it('shows the empty state with a link to the shifts page', () => {
    plan.value = makePlan([]);
    const w = render();
    expect(w.get('[data-test="empty"]').text()).toBe('helper.noSignups');
    expect(w.get('[data-test="to-shifts"]').attributes('href')).toBe('/helper/events/e1/shifts');
    expect(w.find('[data-test="shift"]').exists()).toBe(false);
  });

  it('shows only the notice for a concept event', () => {
    plan.value = makePlan([], 'concept');
    const w = render();
    expect(w.get('[data-test="not-open"]').text()).toBe('helper.notOpen');
    expect(w.find('[data-test="empty"]').exists()).toBe(false);
  });

  it('shows archived shifts without any action', () => {
    plan.value = makePlan(['next', 'later'], 'archived');
    const w = render();
    expect(w.findAll('[data-test="shift"]').length).toBeGreaterThan(0);
    expect(w.find('[data-test="sign-out"]').exists()).toBe(false);
    expect(w.find('[data-test="archived"]').exists()).toBe(true);
  });

  it('hints at the missing name and opens the name form', async () => {
    expect(render().find('[data-test="no-name"]').exists()).toBe(false);
    person.value = { name: null };
    const w = render();
    await w.get('[data-test="set-name"]').trigger('click');
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('shows the neutral error when the plan could not be loaded', () => {
    plan.value = null;
    planError.value = { code: 'not_found' };
    expect(render().get('[data-test="error"]').text()).toBe('errors.not_found');
  });
});

describe('helper start decisions', () => {
  it('picks the day of the query only when it is one of the days', () => {
    const days = [{ date: '2026-07-10' }, { date: '2026-07-11' }];
    expect(dayIndexForQuery(days, '2026-07-11')).toBe(1);
    expect(dayIndexForQuery(days, ['2026-07-11', 'x'])).toBe(1);
    expect(dayIndexForQuery(days, '2026-07-12')).toBeNull();
    expect(dayIndexForQuery(days, 'garbage')).toBeNull();
    expect(dayIndexForQuery(days, undefined)).toBeNull();
  });

  it('redirects only for exactly one event', () => {
    expect(helperHomeRedirect([{ id: 'e 1' }])).toBe('/helper/events/e%201');
    expect(helperHomeRedirect([])).toBeNull();
    expect(helperHomeRedirect([{ id: 'a' }, { id: 'b' }])).toBeNull();
  });
});

describe('helper home page', () => {
  const event = (id: string): EventDto => ({ id, name: `Event ${id}`, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z', timezone: ZONE, status: 'ongoing', locales: ['de'], defaultLocale: 'de', isManager: false, isOwner: false });
  const navigate = vi.fn();
  const mountHome = async (events: EventDto[]) => {
    vi.stubGlobal('useEventApi', () => ({ listOwn: () => Promise.resolve(events) }));
    vi.stubGlobal('useAsyncData', async (_k: string, fn: () => Promise<unknown>) => ({ data: ref(await fn()), error: ref(null) }));
    vi.stubGlobal('navigateTo', navigate);
    const w = mount({ components: { HelperHome }, template: '<Suspense><HelperHome /></Suspense>' }, { global: { mocks: { $t }, stubs: { NuxtLink }, components: { EventList } } });
    await flushPromises();
    return w;
  };

  beforeEach(() => navigate.mockReset());

  it('goes straight to the only event', async () => {
    await mountHome([event('e1')]);
    expect(navigate).toHaveBeenCalledWith('/helper/events/e1', { replace: true });
  });

  it('shows the friendly empty state without events', async () => {
    const w = await mountHome([]);
    expect(navigate).not.toHaveBeenCalled();
    expect(w.get('[data-test="empty"]').text()).toBe('helper.noEvents');
  });

  it('lists several events linking to their helper page, without a role', async () => {
    const w = await mountHome([event('e1'), event('e2')]);
    expect(navigate).not.toHaveBeenCalled();
    const entries = w.findAll('[data-test="event"]');
    expect(entries.map(e => e.get('a').attributes('href'))).toEqual(['/helper/events/e1', '/helper/events/e2']);
    expect(entries[0]!.text()).not.toContain('events.role');
    expect(entries[0]!.text()).toContain('events.status.ongoing');
  });
});
