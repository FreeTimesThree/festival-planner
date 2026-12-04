import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ShiftDialog from '~/components/ShiftDialog.vue';
import type { EventDto, ShiftDto, StationDto } from '~/composables/api-types';

const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key);
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
vi.stubGlobal('useShiftApi', () => ({ create, update, remove }));

const event: Pick<EventDto, 'id' | 'timezone'> = { id: 'e1', timezone: 'Europe/Berlin' };
const STATION = '3f1b1c1e-5a53-4a43-9a53-0d8d7c8a1b11';
const stations: StationDto[] = [{ id: STATION, name: 'Bar', location: null, description: null }];
const shift: ShiftDto = {
  id: 's1', stationId: STATION, startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T11:00:00.000Z', capacity: 3, count: 2, phase: 'event',
};

const render = (props: { day?: string, shift?: ShiftDto } = {}) =>
  mount(ShiftDialog, { props: { event, day: '2026-07-11', stations, ...props }, global: { mocks: { $t: t } } });

describe('shift dialog', () => {
  it('creates a shift on the clicked day; with the checkbox off the end date is the start date', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = render();
    await wrapper.get('[data-test="station"]').setValue(STATION);
    await wrapper.get('[data-test="start-time"]').setValue('09:00');
    await wrapper.get('[data-test="end-time"]').setValue('13:00');
    await wrapper.get('[data-test="capacity"]').setValue('4');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', {
      stationId: STATION, startsAt: '2026-07-11T07:00:00.000Z', endsAt: '2026-07-11T11:00:00.000Z', capacity: 4,
    });
    expect(wrapper.emitted('saved')).toHaveLength(1);
  });

  it('creates a shift over midnight with the end date on the next day', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = render();
    await wrapper.get('[data-test="station"]').setValue(STATION);
    await wrapper.get('[data-test="start-time"]').setValue('22:00');
    await wrapper.get('[data-test="adjust-days"]').setValue(true);
    await wrapper.get('[data-test="end-date"]').setValue('2026-07-12');
    await wrapper.get('[data-test="end-time"]').setValue('02:00');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', {
      stationId: STATION, startsAt: '2026-07-11T20:00:00.000Z', endsAt: '2026-07-12T00:00:00.000Z', capacity: 1,
    });
  });

  it('does not save without a station', () => {
    const wrapper = render();
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined();
  });

  it('fixes the station when editing and sends only times and capacity', async () => {
    update.mockResolvedValueOnce(shift);
    const wrapper = render({ shift });
    expect(wrapper.get('[data-test="station"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-test="capacity"]').setValue('5');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenLastCalledWith('e1', 's1', { startsAt: shift.startsAt, endsAt: shift.endsAt, capacity: 5 });
  });

  it('names the number of sign-ups when the capacity is lowered too far', async () => {
    update.mockRejectedValueOnce({ code: 'shift_capacity_below_assignments', body: { code: 'shift_capacity_below_assignments', count: 2 } });
    const wrapper = render({ shift });
    await wrapper.get('[data-test="capacity"]').setValue('1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.shift_capacity_below_assignments {"count":2}');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });

  it('shows the refusal of a delete and stays open', async () => {
    remove.mockRejectedValueOnce({ code: 'shift_has_assignments', body: { code: 'shift_has_assignments', count: 2 } });
    const wrapper = render({ shift });
    await wrapper.get('[data-test="delete"]').trigger('click');
    expect(remove).not.toHaveBeenCalled();
    await wrapper.get('[data-test="delete-confirm"]').trigger('click');
    await flushPromises();
    expect(remove).toHaveBeenCalledWith('e1', 's1');
    expect(wrapper.get('[data-test="error"]').text()).toContain('errors.shift_has_assignments');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });

  it('locks both days by default and posts the clicked day', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = render();
    expect(wrapper.get('[data-test="date"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-test="end-date"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-test="station"]').setValue(STATION);
    await wrapper.get('[data-test="start-time"]').setValue('09:00');
    await wrapper.get('[data-test="end-time"]').setValue('13:00');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', {
      stationId: STATION, startsAt: '2026-07-11T07:00:00.000Z', endsAt: '2026-07-11T11:00:00.000Z', capacity: 1,
    });
  });

  it('unlocks both days with the checkbox and returns to the clicked day when it is switched off', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = render();
    await wrapper.get('[data-test="station"]').setValue(STATION);
    await wrapper.get('[data-test="adjust-days"]').setValue(true);
    expect(wrapper.get('[data-test="date"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.get('[data-test="end-date"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-test="date"]').setValue('2026-07-14');
    await wrapper.get('[data-test="adjust-days"]').setValue(false);
    await wrapper.get('[data-test="start-time"]').setValue('09:00');
    await wrapper.get('[data-test="end-time"]').setValue('13:00');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', expect.objectContaining({
      startsAt: '2026-07-11T07:00:00.000Z', endsAt: '2026-07-11T11:00:00.000Z',
    }));
  });

  it('falls back to the start date when the checkbox is switched off again', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = render();
    await wrapper.get('[data-test="station"]').setValue(STATION);
    await wrapper.get('[data-test="adjust-days"]').setValue(true);
    await wrapper.get('[data-test="end-date"]').setValue('2026-07-13');
    await wrapper.get('[data-test="adjust-days"]').setValue(false);
    await wrapper.get('[data-test="start-time"]').setValue('09:00');
    await wrapper.get('[data-test="end-time"]').setValue('13:00');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', expect.objectContaining({ endsAt: '2026-07-11T11:00:00.000Z' }));
  });

  it('opens a shift across midnight with the checkbox on, a same-day shift with it off', () => {
    const night: ShiftDto = { ...shift, startsAt: '2026-07-10T20:00:00.000Z', endsAt: '2026-07-11T00:00:00.000Z' }; // 22:00 to 02:00
    const over = render({ shift: night });
    expect((over.get('[data-test="adjust-days"]').element as HTMLInputElement).checked).toBe(true);
    expect(over.get('[data-test="end-date"]').attributes('disabled')).toBeUndefined();
    const same = render({ shift });
    expect((same.get('[data-test="adjust-days"]').element as HTMLInputElement).checked).toBe(false);
  });

  it('starts a new shift at the proposed start time', async () => {
    create.mockResolvedValueOnce(shift);
    const wrapper = mount(ShiftDialog, { props: { event, day: '2026-07-11', stations, stationId: STATION, startTime: '13:00' }, global: { mocks: { $t: t } } });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('e1', expect.objectContaining({ startsAt: '2026-07-11T11:00:00.000Z' }));
  });
});
