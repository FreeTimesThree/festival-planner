import { flushPromises, mount } from '@vue/test-utils';
import NewEventPage from '~/pages/manager/events/new.vue';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import EventList from '~/components/EventList.vue';
import EventOverview from '~/components/EventOverview.vue';
import { eventActions } from '~/utils/event-overview';
import type { EventDto } from '~/composables/api-types';
import { eventInputSchema } from '#shared/schemas';
import { createEventForm, instantsToFormValues, validateEventForm, type EventFormValues } from '~/utils/event-form';
import { eventDateRange } from '~/utils/event-list';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const t = (key: string) => key;

const event = (over: Partial<EventDto> = {}): EventDto => ({
  id: 'e1', name: 'Bike Fest', startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z',
  timezone: 'Europe/Berlin', status: 'concept', locales: ['de'], defaultLocale: 'de', isManager: true, isOwner: false, ...over,
});

const valid: EventFormValues = { name: 'Bike Fest', startDate: '2026-07-10', endDate: '2026-07-12', startTime: '', endTime: '', locales: ['de', 'en'], defaultLocale: 'de' };

describe('event list', () => {
  const render = (events: EventDto[]) => mount(EventList, { props: { events, locale: 'de' }, global: { mocks: { $t: t }, stubs: { NuxtLink } } });

  it('renders entries with dates in the event zone, status, role and a link', () => {
    const wrapper = render([event(), event({ id: 'e2', name: 'Night', isOwner: true, status: 'ongoing' })]);
    const entries = wrapper.findAll('[data-test="event"]');
    expect(entries).toHaveLength(2);
    expect(entries[0]!.text()).toContain('Bike Fest');
    expect(entries[0]!.text()).toContain('10.07.2026 – 12.07.2026');
    expect(entries[0]!.text()).toContain('events.status.concept');
    expect(entries[0]!.text()).toContain('events.role.manager');
    expect(entries[1]!.text()).toContain('events.role.owner');
    expect(entries[0]!.get('a').attributes('href')).toBe('/manager/events/e1');
  });

  it('shows the empty state without events', () => {
    const wrapper = render([]);
    expect(wrapper.get('[data-test="empty"]').text()).toBe('events.empty');
    expect(wrapper.find('[data-test="event"]').exists()).toBe(false);
  });

  it('shows a time only where it differs from the whole-day case', () => {
    expect(eventDateRange(event({ startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' }), 'de')).toBe('10.07.2026 10:00 – 20:00');
    expect(eventDateRange(event({ startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-12T18:00:00.000Z' }), 'de')).toBe('10.07.2026 10:00 – 12.07.2026 20:00');
    expect(eventDateRange(event({ endsAt: '2026-07-12T18:00:00.000Z' }), 'de')).toBe('10.07.2026 – 12.07.2026 20:00');
    expect(eventDateRange(event({ startsAt: '2026-07-10T08:00:00.000Z' }), 'de')).toBe('10.07.2026 10:00 – 12.07.2026');
  });

  it('shows a one-day event as one date', () => {
    expect(eventDateRange(event({ endsAt: '2026-07-10T22:00:00.000Z' }), 'de')).toBe('10.07.2026');
  });
});

describe('create form validation', () => {
  it('builds start and end instants in Europe/Berlin (end = end of the last day)', () => {
    const { input, errors } = validateEventForm(valid);
    expect(errors).toEqual({});
    expect(input).toMatchObject({ startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' });
  });

  it('accepts a one-day event and rejects an end day before the start day', () => {
    expect(validateEventForm({ ...valid, endDate: '2026-07-10' }).input).not.toBeNull();
    expect(validateEventForm({ ...valid, endDate: '2026-07-09' }).errors.endDate).toBe('endBeforeStart');
  });

  it('rejects empty name, missing dates and no language', () => {
    expect(validateEventForm({ ...valid, name: '  ' }).errors.name).toBe('nameRequired');
    expect(validateEventForm({ ...valid, startDate: '' }).errors.startDate).toBe('dateTimeInvalid');
    expect(validateEventForm({ ...valid, locales: [] }).errors.locales).toBe('localesRequired');
  });

  it('rejects a default language outside the chosen ones', () => {
    expect(validateEventForm({ ...valid, locales: ['de'], defaultLocale: 'en' }).errors.defaultLocale).toBe('defaultLocaleNotInLocales');
  });
});

describe('event times in the form', () => {
  const timed = { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '20:00' };

  it('builds a same-day 10:00-20:00 event and rejects an end not after the start on the same day', () => {
    expect(validateEventForm(timed).input).toMatchObject({ startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' });
    expect(validateEventForm({ ...timed, endTime: '09:00' }).errors.endDate).toBe('endBeforeStart');
    expect(validateEventForm({ ...timed, endTime: '10:00' }).errors.endDate).toBe('endBeforeStart');
  });

  it('treats each empty time as the whole-day default, independently', () => {
    expect(validateEventForm({ ...timed, startTime: '' }).input).toMatchObject({ startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' });
    expect(validateEventForm({ ...timed, endTime: '' }).input).toMatchObject({ startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T22:00:00.000Z' });
    expect(validateEventForm({ ...timed, startTime: 'xx' }).errors.startDate).toBe('dateTimeInvalid');
  });

  it('turns stored instants back into form values (empty = 00:00 start / end of day)', () => {
    expect(instantsToFormValues('2026-07-09T22:00:00.000Z', '2026-07-12T22:00:00.000Z')).toEqual({ startDate: '2026-07-10', endDate: '2026-07-12', startTime: '', endTime: '' });
    expect(instantsToFormValues('2026-07-10T08:00:00.000Z', '2026-07-10T18:00:00.000Z')).toEqual({ startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '20:00' });
    expect(instantsToFormValues('2026-07-10T08:00:00.000Z', '2026-07-10T22:00:00.000Z')).toEqual({ startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '' });
    for (const [a, b] of [['2026-07-09T22:00:00.000Z', '2026-07-12T22:00:00.000Z'], ['2026-07-10T08:00:00.000Z', '2026-07-10T18:00:00.000Z'], ['2026-07-10T08:00:00.000Z', '2026-07-10T22:00:00.000Z']] as const) {
      expect(validateEventForm({ ...valid, ...instantsToFormValues(a, b) }).input).toMatchObject({ startsAt: a, endsAt: b });
    }
  });
});

describe('create form page', () => {
  vi.stubGlobal('useEventApi', () => ({ create: vi.fn() }));

  it('sends the whole-day instants for empty times, the typed ones otherwise, and blocks an end before the start', async () => {
    const wrapper = mount(NewEventPage, { global: { mocks: { $t: t } } });
    await wrapper.get('#event-name').setValue('Bike Fest');
    await wrapper.get('#event-start').setValue('2026-07-10');
    await wrapper.get('#event-end').setValue('2026-07-10');
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-test="start-time"]').setValue('10:00');
    await wrapper.get('[data-test="end-time"]').setValue('20:00');
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-test="end-time"]').setValue('09:00');
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined();
  });
});

describe('create form flow', () => {
  it('cannot save until name and dates are valid, then posts the body and returns the id', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'new1' });
    const flow = createEventForm({ create });
    expect(flow.canSave.value).toBe(false);
    flow.values.name = 'Bike Fest';
    flow.values.startDate = '2026-07-10';
    expect(flow.canSave.value).toBe(false);
    flow.values.endDate = '2026-07-12';
    expect(flow.canSave.value).toBe(true);

    expect(await flow.save()).toBe('new1');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bike Fest', startsAt: '2026-07-09T22:00:00.000Z' }));
  });

  it('moves the default language when its checkbox is cleared', () => {
    const flow = createEventForm({ create: vi.fn() });
    flow.toggleLocale('de', false);
    expect(flow.values.locales).toEqual(['en']);
    expect(flow.values.defaultLocale).toBe('en');
    flow.toggleLocale('en', false);
    expect(flow.canSave.value).toBe(false);
  });

  it('maps a refusal to the forbidden message and does not send an invalid form', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'forbidden' });
    const flow = createEventForm({ create });
    expect(await flow.save()).toBeNull();
    expect(create).not.toHaveBeenCalled();
    Object.assign(flow.values, valid);
    expect(await flow.save()).toBeNull();
    expect(flow.errorKey.value).toBe('errors.forbidden');
  });
});

describe('client validation against the shared schema', () => {
  const FIELD = { name: 'name', startsAt: 'startDate', endsAt: 'endDate', locales: 'locales', defaultLocale: 'defaultLocale' } as const;

  const samples: EventFormValues[] = [
    valid,
    { ...valid, endDate: '2026-07-10' },
    { ...valid, endDate: '2026-07-09' },
    { ...valid, name: '' },
    { ...valid, name: '   ' },
    { ...valid, name: 'x'.repeat(100) },
    { ...valid, name: 'x'.repeat(101) },
    { ...valid, startDate: '' },
    { ...valid, endDate: '' },
    { ...valid, locales: [] },
    { ...valid, locales: ['de'], defaultLocale: 'en' },
    { ...valid, locales: ['de', 'de'] },
    { ...valid, locales: ['fr' as 'de'] },
    { ...valid, defaultLocale: 'fr' as 'de' },
    { ...valid, name: '', endDate: '2026-07-09', locales: [] },
    { ...valid, startDate: '2026-03-29', endDate: '2026-03-29' },
    { ...valid, startDate: '2026-12-31', endDate: '2027-01-01' },
    { ...valid, startDate: '0227-04-20', endDate: '2027-04-26' },
    { ...valid, startDate: '2027-04-20', endDate: '2102-04-26' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '20:00' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '20:00', endTime: '10:00' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '10:00' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '10:00', endTime: '' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-10', startTime: '', endTime: '00:00' },
    { ...valid, startDate: '2026-07-10', endDate: '2026-07-11', startTime: '10:00', endTime: '00:00' },
  ];

  it.each(samples.map((s, i) => [i, s] as const))('sample %i gives the same verdict, body and messages as eventInputSchema', (_i, values) => {
    const mine = validateEventForm(values);
    const body = mine.input ?? {
      name: values.name,
      startsAt: values.startDate ? `${values.startDate}T00:00:00.000Z` : '',
      endsAt: values.endDate ? `${values.endDate}T00:00:00.000Z` : '',
      locales: values.locales,
      defaultLocale: values.defaultLocale,
    };
    const parsed = eventInputSchema.safeParse(body);
    expect(parsed.success).toBe(mine.input !== null);
    if (parsed.success) {
      expect(parsed.data.startsAt.toISOString()).toBe(mine.input!.startsAt);
      expect(parsed.data.locales).toEqual(mine.input!.locales);
      return;
    }
    const theirs: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = FIELD[String(issue.path[0]) as keyof typeof FIELD];
      if (!theirs[field]) {
        theirs[field] = issue.message.replace(/^event\./, '');
      }
    }
    // Date fields: the schema sees the placeholder instants above, so only compare the other fields' messages and the date ones when empty.
    for (const field of ['name', 'locales', 'defaultLocale'] as const) {
      expect(mine.errors[field]).toBe(theirs[field]);
    }
    if (!values.startDate) {
      expect(mine.errors.startDate).toBe(theirs.startDate);
    }
    if (!values.endDate || mine.errors.endDate === 'endBeforeStart') {
      expect(mine.errors.endDate).toBe(theirs.endDate);
    }
  });
});

describe('event overview', () => {
  const update = vi.fn();
  const setStatus = vi.fn();
  vi.stubGlobal('useEventApi', () => ({ update, setStatus }));
  vi.stubGlobal('useI18n', () => ({ locale: ref('de') }));
  vi.stubGlobal('refreshNuxtData', vi.fn());
  const render = (over: Partial<EventDto> = {}, hasStations = false) => mount(EventOverview, {
    props: { event: event(over), hasStations },
    global: { mocks: { $t: t }, stubs: { NuxtLink } },
  });

  it('leads the primary step to stations while the event has none, then to days and shifts', () => {
    expect(render().get('[data-test="next-step"]').attributes('href')).toBe('/manager/events/e1/stations');
    expect(render({}, true).get('[data-test="next-step"]').attributes('href')).toBe('/manager/events/e1/days');
  });

  it('makes edit a secondary button next to the primary step', () => {
    const edit = render().get('[data-test="edit"]');
    expect(edit.classes()).toContain('secondary');
    expect(render().get('[data-test="next-step"]').classes()).not.toContain('secondary');
  });

  it('still lets the owner open the event with no station or shift', async () => {
    setStatus.mockResolvedValueOnce(event({ isOwner: true, status: 'ongoing' }));
    const wrapper = render({ isOwner: true }, false);
    const open = wrapper.get('[data-test="open"]');
    expect(open.attributes('disabled')).toBeUndefined();
    await open.trigger('click');
    await flushPromises();
    expect(setStatus).toHaveBeenLastCalledWith('e1', 'ongoing');
    expect(wrapper.get('[data-test="status"]').text()).toBe('events.status.ongoing');
  });

  it('decides the buttons by role and status', () => {
    expect(eventActions(event({ isOwner: true, isManager: true }))).toEqual({ edit: true, open: true, backToConcept: false, nextSteps: true });
    expect(eventActions(event({ isOwner: false, status: 'concept' }))).toMatchObject({ edit: true, open: false, backToConcept: false });
    expect(eventActions(event({ isOwner: true, status: 'ongoing' }))).toMatchObject({ open: false, backToConcept: true, nextSteps: false });
    expect(eventActions(event({ isOwner: true, isManager: true, status: 'archived' }))).toEqual({ edit: false, open: false, backToConcept: false, nextSteps: false });
  });

  it('shows status and dates, the owner button only for the owner', () => {
    const manager = render();
    expect(manager.get('[data-test="status"]').text()).toBe('events.status.concept');
    expect(manager.get('[data-test="dates"]').text()).toBe('10.07.2026 – 12.07.2026');
    expect(manager.find('[data-test="open"]').exists()).toBe(false);
    expect(manager.find('[data-test="next-steps"]').exists()).toBe(true);
    expect(render({ isOwner: true }).find('[data-test="open"]').exists()).toBe(true);
  });

  it('offers no editing buttons for an archived event', () => {
    const wrapper = render({ isOwner: true, status: 'archived' });
    expect(wrapper.get('[data-test="status"]').text()).toBe('events.status.archived');
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('opens the event and shows a refusal when going back to concept', async () => {
    setStatus.mockResolvedValueOnce(event({ isOwner: true, status: 'ongoing' }));
    const wrapper = render({ isOwner: true });
    await wrapper.get('[data-test="open"]').trigger('click');
    await flushPromises();
    expect(setStatus).toHaveBeenCalledWith('e1', 'ongoing');
    expect(wrapper.get('[data-test="status"]').text()).toBe('events.status.ongoing');
    setStatus.mockRejectedValueOnce({ code: 'event_has_assignments' });
    await wrapper.get('[data-test="back-to-concept"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-test="status-error"]').text()).toBe('errors.event_has_assignments');
    expect(wrapper.get('[data-test="status"]').text()).toBe('events.status.ongoing');
  });

  it('edits through the shared form, prefilled from the event, and saves with update', async () => {
    update.mockImplementation(async (_id: string, input: { name: string }) => event({ name: input.name }));
    const wrapper = render({ startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' });
    await wrapper.get('[data-test="edit"]').trigger('click');
    expect((wrapper.get('#event-name').element as HTMLInputElement).value).toBe('Bike Fest');
    expect((wrapper.get('[data-test="start-time"]').element as HTMLInputElement).value).toBe('10:00');
    await wrapper.get('#event-name').setValue('Night Ride');
    await wrapper.get('[data-test="form"]').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith('e1', expect.objectContaining({ name: 'Night Ride', startsAt: '2026-07-10T08:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' }));
    expect(wrapper.find('[data-test="form"]').exists()).toBe(false);
  });
});
