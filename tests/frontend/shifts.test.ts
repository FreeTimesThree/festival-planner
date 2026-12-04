import { describe, expect, it, vi } from 'vitest';
import type { ShiftDto } from '~/composables/api-types';
import { shiftInputSchema } from '#shared/schemas';
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control';
import { createShiftForm, newShiftValues, parseCapacity, shiftToFormValues, validateShiftForm, type ShiftFormValues } from '~/utils/shift-form';

const ZONE = 'Europe/Berlin';
const STATION = '3f1b1c1e-5a53-4a43-9a53-0d8d7c8a1b11';

const shift = (over: Partial<ShiftDto> = {}): ShiftDto => ({
  id: 's1', stationId: STATION, startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T11:00:00.000Z', capacity: 3, count: 0, phase: 'event', ...over,
});

describe('shift form values', () => {
  it('maps stored shifts to form values (end at midnight = empty end time on the day before)', () => {
    expect(shiftToFormValues(shift({ startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-11T22:00:00.000Z' }), ZONE))
      .toEqual({ stationId: STATION, date: '2026-07-11', startTime: '00:00', endDate: '2026-07-11', endTime: '', capacity: '3' });
    expect(shiftToFormValues(shift(), ZONE)).toMatchObject({ date: '2026-07-10', startTime: '09:00', endDate: '2026-07-10', endTime: '13:00' });
  });

  it('maps a shift over midnight and one over several days', () => {
    expect(shiftToFormValues(shift({ startsAt: '2026-07-10T20:00:00.000Z', endsAt: '2026-07-11T02:30:00.000Z' }), ZONE))
      .toMatchObject({ date: '2026-07-10', startTime: '22:00', endDate: '2026-07-11', endTime: '04:30' });
    expect(shiftToFormValues(shift({ startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' }), ZONE))
      .toMatchObject({ date: '2026-07-11', startTime: '00:00', endDate: '2026-07-12', endTime: '' });
  });

  it('round-trips stored shifts through the form', () => {
    for (const s of [shift(), shift({ startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' })]) {
      const result = validateShiftForm(shiftToFormValues(s, ZONE), ZONE);
      expect(result.input).toEqual({ stationId: STATION, startsAt: s.startsAt, endsAt: s.endsAt, capacity: 3 });
    }
  });

  it('prefills a new shift: same day, 00:00 to 24:00, capacity 1', () => {
    expect(newShiftValues('2026-07-11', STATION)).toEqual({ stationId: STATION, date: '2026-07-11', startTime: '00:00', endDate: '2026-07-11', endTime: '', capacity: '1' });
    expect(validateShiftForm(newShiftValues('2026-07-11', STATION), ZONE).input)
      .toMatchObject({ startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-11T22:00:00.000Z', capacity: 1 });
  });

  it('treats an empty end date as the start date', () => {
    const values = { ...newShiftValues('2026-07-11', STATION), startTime: '09:00', endDate: '', endTime: '13:00' };
    expect(validateShiftForm(values, ZONE).input).toMatchObject({ startsAt: '2026-07-11T07:00:00.000Z', endsAt: '2026-07-11T11:00:00.000Z' });
  });

  it('parses the capacity text', () => {
    expect([parseCapacity('1'), parseCapacity(' 1000 '), parseCapacity(7)]).toEqual([1, 1000, 7]);
    expect(['0', '1001', '2.5', 'abc', '', '-3'].map(parseCapacity)).toEqual([null, null, null, null, null, null]);
  });
});

describe('shift form state', () => {
  const api = () => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn() });

  it('creates with the instants in the event zone', async () => {
    const a = api();
    a.create.mockResolvedValueOnce(shift());
    const form = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-11', stationId: STATION, api: a });
    form.values.capacity = '4';
    expect(await form.save()).toEqual(shift());
    expect(a.create).toHaveBeenCalledWith('e1', { stationId: STATION, startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-11T22:00:00.000Z', capacity: 4 });
  });

  it('blocks saving without a station or with an invalid capacity', async () => {
    const a = api();
    const form = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-11', api: a });
    expect(form.canSave.value).toBe(false);
    expect(await form.save()).toBeNull();
    form.values.stationId = STATION;
    form.values.capacity = '0';
    expect(form.shownErrors.value.capacity).toBe('capacityInvalid');
    expect(a.create).not.toHaveBeenCalled();
  });

  it('lets the end date follow the start date while they were equal', () => {
    const form = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-11', stationId: STATION, api: api() });
    form.endsOtherDay.value = true;
    form.values.date = '2026-07-12';
    expect(form.values.endDate).toBe('2026-07-12');
    form.values.endDate = '2026-07-13';
    form.values.date = '2026-07-14';
    expect(form.values.endDate).toBe('2026-07-13');
    expect(form.shownErrors.value.endTime).toBe('endBeforeStart');
  });

  it('updates only times and capacity in edit mode and shows the refusal', async () => {
    const a = api();
    a.update.mockRejectedValueOnce({ code: 'shift_capacity_below_assignments' });
    const form = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-10', shift: shift(), api: a });
    form.values.capacity = '2';
    expect(await form.save()).toBeNull();
    expect(a.update).toHaveBeenCalledWith('e1', 's1', { startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T11:00:00.000Z', capacity: 2 });
    expect(form.errorKey.value).toBe('errors.shift_capacity_below_assignments');
  });

  it('removes in edit mode only and shows a refusal', async () => {
    const a = api();
    const create = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-10', api: a });
    expect(await create.remove()).toBe(false);
    a.remove.mockRejectedValueOnce({ code: 'shift_has_assignments' });
    const form = createShiftForm({ eventId: 'e1', zone: ZONE, day: '2026-07-10', shift: shift(), api: a });
    expect(await form.remove()).toBe(false);
    expect(form.errorKey.value).toBe('errors.shift_has_assignments');
    a.remove.mockResolvedValueOnce(undefined);
    expect(await form.remove()).toBe(true);
  });
});

describe('dialog helper', () => {
  it('uses showModal and close when present, the open attribute otherwise', () => {
    const modal = {
      open: false,
      showModal: vi.fn(() => {
        modal.open = true;
      }),
      close: vi.fn(() => {
        modal.open = false;
      }),
    };
    openDialog(modal);
    openDialog(modal);
    expect(modal.showModal).toHaveBeenCalledTimes(1);
    closeDialog(modal);
    expect(modal.close).toHaveBeenCalledTimes(1);

    const plain = {
      open: false,
      setAttribute: vi.fn(() => {
        plain.open = true;
      }),
      removeAttribute: vi.fn(() => {
        plain.open = false;
      }),
    };
    openDialog(plain);
    expect(plain.setAttribute).toHaveBeenCalledWith('open', '');
    closeDialog(plain);
    expect(plain.removeAttribute).toHaveBeenCalledWith('open');
    expect(() => openDialog(null)).not.toThrow();
  });

  it('tells a backdrop click from a click inside', () => {
    const el = {};
    expect(isBackdropClick({ target: el, currentTarget: el })).toBe(true);
    expect(isBackdropClick({ target: {}, currentTarget: el })).toBe(false);
  });
});

describe('client validation against the shared schema', () => {
  const valid: ShiftFormValues = { stationId: STATION, date: '2026-07-10', startTime: '09:00', endDate: '2026-07-10', endTime: '13:30', capacity: '5' };
  const samples: ShiftFormValues[] = [
    valid,
    { ...valid, endTime: '09:00' },
    { ...valid, endTime: '08:00' },
    { ...valid, endTime: '' },
    { ...valid, startTime: '', endTime: '' },
    { ...valid, startTime: '', endTime: '00:00' },
    { ...valid, startTime: '23:59', endTime: '' },
    { ...valid, startTime: '22:00', endDate: '2026-07-11', endTime: '04:00' },
    { ...valid, endDate: '' },
    { ...valid, endDate: '', endTime: '' },
    { ...valid, endDate: '2026-07-09' },
    { ...valid, endDate: '2026-07-12', endTime: '' },
    { ...valid, date: '2026-03-29', endDate: '2026-03-29', startTime: '02:30', endTime: '03:30' },
    { ...valid, date: '2026-10-25', endDate: '2026-10-25', startTime: '02:00', endTime: '03:00' },
    { ...valid, date: '1999-12-31', endDate: '1999-12-31' },
    { ...valid, date: '2100-12-31', endDate: '2100-12-31', endTime: '' },
    { ...valid, date: '2100-12-31', endDate: '2101-01-01' },
    { ...valid, date: '' },
    { ...valid, date: '2026-13-40' },
    { ...valid, endDate: '2026-13-40' },
    { ...valid, capacity: '0' },
    { ...valid, capacity: '1' },
    { ...valid, capacity: '1000' },
    { ...valid, capacity: '1001' },
    { ...valid, capacity: '2.5' },
    { ...valid, capacity: '' },
    { ...valid, capacity: 'abc' },
    { ...valid, capacity: '-1' },
    { ...valid, stationId: '' },
    { ...valid, stationId: 'not-a-uuid' },
  ];

  /** The body the form would send; for unparseable parts a placeholder that fails the schema too. */
  function bodyFor(values: ShiftFormValues): Record<string, unknown> {
    const mine = validateShiftForm(values, ZONE);
    if (mine.input) {
      return mine.input;
    }
    const endDate = values.endDate === '' ? values.date : values.endDate;
    const usable = mine.errors.endTime === 'endBeforeStart';
    // The dates alone (capacity and station made valid): their instants are sent when only other fields are wrong.
    const dates = validateShiftForm({ ...values, capacity: '1', stationId: STATION }, ZONE).input;
    const at = (date: string, time: string) => validateShiftForm({ ...valid, date, endDate: date, startTime: time === '24:00' ? '00:00' : time, endTime: '' }, ZONE).input;
    const instant = (date: string, time: string) => {
      const base = new Date(at(date, time)!.startsAt);
      return (time === '24:00' ? new Date(base.getTime() + 24 * 3600 * 1000) : base).toISOString();
    };
    return {
      stationId: values.stationId,
      startsAt: dates?.startsAt ?? (usable ? instant(values.date, values.startTime || '00:00') : 'invalid'),
      endsAt: dates?.endsAt ?? (usable ? instant(endDate, values.endTime || '24:00') : 'invalid'),
      capacity: parseCapacity(values.capacity) ?? Number(values.capacity === '' ? 'x' : values.capacity),
    };
  }

  it.each(samples.map((s, i) => [i, s] as const))('sample %i gives the same verdict, instants and messages as shiftInputSchema', (_i, values) => {
    const mine = validateShiftForm(values, ZONE);
    const parsed = shiftInputSchema.safeParse(bodyFor(values));
    // A station that is not a UUID is only checked by the server; the form just requires one to be chosen.
    if (values.stationId === 'not-a-uuid') {
      expect(parsed.success).toBe(false);
      expect(mine.input).not.toBeNull();
      return;
    }
    expect(parsed.success).toBe(mine.input !== null);
    if (parsed.success) {
      expect(parsed.data.startsAt.toISOString()).toBe(mine.input!.startsAt);
      expect(parsed.data.endsAt.toISOString()).toBe(mine.input!.endsAt);
      expect(parsed.data.capacity).toBe(mine.input!.capacity);
      return;
    }
    const messages = parsed.error.issues.map(i => i.message.replace(/^shift\./, ''));
    if (mine.errors.stationId) {
      expect(messages).toContain('stationIdInvalid');
    }
    if (mine.errors.capacity) {
      expect(messages.some(m => m.startsWith('capacity'))).toBe(true);
    }
    if (mine.errors.endTime === 'endBeforeStart') {
      expect(messages).toContain('endBeforeStart');
    }
    if (mine.errors.date || mine.errors.startTime || mine.errors.endDate || (mine.errors.endTime && mine.errors.endTime !== 'endBeforeStart')) {
      expect(messages).toContain('dateTimeInvalid');
    }
    // Every message of the schema has a counterpart in the form.
    const fieldErrors = Object.values(mine.errors);
    const covers = (m: string) => fieldErrors.includes(m) || (m.startsWith('capacity') && fieldErrors.includes('capacityInvalid')) || (m === 'stationIdInvalid' && fieldErrors.includes('stationRequired'));
    for (const m of messages) {
      expect(covers(m), m).toBe(true);
    }
  });
});
