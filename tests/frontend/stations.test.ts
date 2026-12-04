import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import StationList from '~/components/StationList.vue';
import type { StationDto } from '~/composables/api-types';
import { stationInputSchema } from '#shared/schemas';
import { newStationInput, validateStationDetails } from '~/utils/station-form';

const t = (key: string) => key;
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
vi.stubGlobal('useStationApi', () => ({ create, update, remove }));

const station = (id: string, name: string, over: Partial<StationDto> = {}): StationDto => ({ id, name, location: null, description: null, ...over });
const render = (stations: StationDto[]) =>
  mount(StationList, { props: { eventId: 'e1', stations }, global: { mocks: { $t: t } } });

describe('station list', () => {
  it('lists name, place and description, with no floater or staffing', () => {
    const wrapper = render([station('a', 'Bar', { location: 'Hall 1', description: 'Rubber boots needed' })]);
    expect(wrapper.get('[data-test="station-name"]').text()).toBe('Bar');
    expect(wrapper.get('[data-test="station-location"]').text()).toBe('Hall 1');
    expect(wrapper.get('[data-test="station-description"]').text()).toBe('Rubber boots needed');
    expect(wrapper.find('[data-test="floater-row"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="required"]').exists()).toBe(false);
  });

  it('names the row buttons with the station', () => {
    const named = (key: string, p?: { name?: string }) => `${key} ${p?.name ?? ''}`;
    const wrapper = mount(StationList, { props: { eventId: 'e1', stations: [station('a', 'Bar')] }, global: { mocks: { $t: named } } });
    expect(wrapper.get('[data-test="edit-station"]').text()).toContain('Bar');
    expect(wrapper.get('[data-test="delete-station"]').text()).toContain('Bar');
  });

  it('creates a station with name, place and description (the form shows the description field)', async () => {
    create.mockResolvedValueOnce(station('n', 'Info'));
    const wrapper = render([]);
    await wrapper.get('[data-test="create-station"]').trigger('click');
    expect(wrapper.find('[data-test="description"]').exists()).toBe(true);
    await wrapper.get('[data-test="name"]').setValue(' Info ');
    await wrapper.get('[data-test="location"]').setValue('Hall 1');
    await wrapper.get('[data-test="description"]').setValue('Rubber boots needed');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledWith('e1', { name: 'Info', location: 'Hall 1', description: 'Rubber boots needed' });
    expect(wrapper.emitted('refresh')).toHaveLength(1);
  });

  it('deletes only after confirmation and shows the refusal for a station with sign-ups', async () => {
    const wrapper = render([station('a', 'Bar')]);
    await wrapper.get('[data-test="delete-station"]').trigger('click');
    expect(remove).not.toHaveBeenCalled();
    remove.mockRejectedValueOnce({ code: 'station_has_assignments' });
    await wrapper.get('[data-test="delete-station-confirm"]').trigger('click');
    await flushPromises();
    expect(remove).toHaveBeenCalledWith('e1', 'a');
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.station_has_assignments');
    expect(wrapper.emitted('refresh')).toBeUndefined();
  });
});

describe('station form validation', () => {
  it('agrees with the shared schema on the fields', () => {
    const samples = [
      { name: 'Bar', location: '', description: '' },
      { name: '  ', location: '', description: '' },
      { name: 'x'.repeat(100), location: 'y'.repeat(200), description: 'z'.repeat(2000) },
      { name: 'x'.repeat(101), location: '', description: '' },
      { name: 'Bar', location: 'y'.repeat(201), description: '' },
      { name: 'Bar', location: '', description: 'z'.repeat(2001) },
    ];
    for (const s of samples) {
      const mine = validateStationDetails(s);
      const schema = stationInputSchema.safeParse(newStationInput(mine.values));
      expect(Object.keys(mine.errors).length === 0, JSON.stringify(s).slice(0, 40)).toBe(schema.success);
    }
  });
});
