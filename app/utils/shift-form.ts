import { computed, reactive, ref, watch } from 'vue';
import { isInstantInRange } from '#shared/domain';
import { instantToLocal, localToInstant } from '#shared/time';
import type { ShiftDto, ShiftInput, ShiftUpdateInput } from '~/composables/api-types';
import { errorMessageKey } from './error-message-key';

export interface ShiftFormValues {
  /** Id of the station of the shift; fixed in edit mode. */
  stationId: string
  /** YYYY-MM-DD of the day the shift starts (native date input). */
  date: string
  /** HH:MM, empty = 00:00. */
  startTime: string
  /** YYYY-MM-DD of the end; empty or equal means the start date. */
  endDate: string
  /** HH:MM, empty = 24:00 (00:00 of the day after the end date): the native time input cannot show 24:00. */
  endTime: string
  /** Text of the number field. */
  capacity: string
}

export type ShiftFormField = 'stationId' | 'date' | 'startTime' | 'endDate' | 'endTime' | 'capacity';

export interface ShiftFormResult {
  /** The request body, set only when everything is valid. */
  input: ShiftInput | null
  /** i18n key below `shifts.error.` per field (the part after `shift.` of the schema message). */
  errors: Partial<Record<ShiftFormField, string>>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CAPACITY_MAX = 1000;

function toInstant(date: string, time: string, zone: string): Date | null {
  if (!DATE.test(date)) {
    return null;
  }
  try {
    const instant = localToInstant(date, time, zone);
    return isInstantInRange(instant) ? instant : null;
  }
  catch {
    return null;
  }
}

/** Capacity from the text of the number field: a whole number from 1 to 1000, else null. */
export function parseCapacity(text: string | number): number | null {
  const raw = String(text).trim();
  if (!/^-?\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return value >= 1 && value <= CAPACITY_MAX ? value : null;
}

/**
 * Start and end in the event zone from the form values. The rules mirror `shiftInputSchema` (`#shared/schemas`), which
 * is not imported here: its Zod build would put Zod-internal URLs into the bundle, which `pnpm check:build` rejects.
 * `tests/frontend/shifts.test.ts` compares this function with the schema on sample inputs; the server validates for real.
 */
export function validateShiftForm(values: ShiftFormValues, zone: string): ShiftFormResult {
  const errors: ShiftFormResult['errors'] = {};
  if (values.stationId === '') {
    errors.stationId = 'stationRequired';
  }
  const endDate = values.endDate === '' ? values.date : values.endDate;
  const startsAt = toInstant(values.date, values.startTime || '00:00', zone);
  const endsAt = toInstant(endDate, values.endTime || '24:00', zone);
  if (!DATE.test(values.date)) {
    errors.date = 'dateTimeInvalid';
  }
  else if (!startsAt) {
    errors.startTime = 'dateTimeInvalid';
  }
  if (!DATE.test(endDate)) {
    errors.endDate = 'dateTimeInvalid';
  }
  else if (!endsAt) {
    errors.endTime = 'dateTimeInvalid';
  }
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
    errors.endTime = 'endBeforeStart';
  }
  const capacity = parseCapacity(values.capacity);
  if (capacity === null) {
    errors.capacity = 'capacityInvalid';
  }
  if (Object.keys(errors).length > 0 || !startsAt || !endsAt || capacity === null) {
    return { input: null, errors };
  }
  return { input: { stationId: values.stationId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), capacity }, errors };
}

/** Date, end date and times of a stored shift in the zone; an end at 00:00 reads `24:00` of the day before. */
export function shiftLocalTimes(shift: Pick<ShiftDto, 'startsAt' | 'endsAt'>, zone: string):
{ date: string, startTime: string, endDate: string, endTime: string } {
  const start = instantToLocal(new Date(shift.startsAt), zone);
  const end = instantToLocal(new Date(shift.endsAt), zone);
  if (end.time === '00:00') {
    const lastDay = instantToLocal(new Date(new Date(shift.endsAt).getTime() - 1), zone);
    return { date: start.date, startTime: start.time, endDate: lastDay.date, endTime: '24:00' };
  }
  return { date: start.date, startTime: start.time, endDate: end.date, endTime: end.time };
}

/** Form values of a stored shift (edit mode): `24:00` becomes the empty end time. */
export function shiftToFormValues(shift: ShiftDto, zone: string): ShiftFormValues {
  const t = shiftLocalTimes(shift, zone);
  return {
    stationId: shift.stationId,
    date: t.date,
    startTime: t.startTime,
    endDate: t.endDate,
    endTime: t.endTime === '24:00' ? '' : t.endTime,
    capacity: String(shift.capacity),
  };
}

/** Prefilled values of "add shift" on a day: `startTime` (default 00:00) to 24:00 of the same day, capacity 1. */
export function newShiftValues(day: string, stationId = '', startTime = '00:00'): ShiftFormValues {
  return { stationId, date: day, startTime, endDate: day, endTime: '', capacity: '1' };
}

export interface ShiftFormApi {
  create: (eventId: string, input: ShiftInput) => Promise<ShiftDto>
  update: (eventId: string, shiftId: string, input: ShiftUpdateInput) => Promise<ShiftDto>
  remove: (eventId: string, shiftId: string) => Promise<unknown>
}

export interface ShiftFormOptions {
  eventId: string
  zone: string
  /** The clicked or target day (YYYY-MM-DD in the zone). */
  day: string
  /** Preselected station of a new shift. */
  stationId?: string
  /** Proposed start time (HH:MM) of a new shift; default 00:00. */
  startTime?: string
  /** Set in edit mode. */
  shift?: ShiftDto
  api: ShiftFormApi
}

const errorKeyOf = (err: unknown) => errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined);
/** Number of sign-ups named by a refusal (`count` in the error body), or null. */
const errorCountOf = (err: unknown): number | null => {
  const count = (err as { body?: { count?: unknown } } | null)?.body?.count;
  return typeof count === 'number' ? count : null;
};

/** State and actions of the shift dialog (create, edit, delete). */
export function createShiftForm(options: ShiftFormOptions) {
  const { eventId, zone, api, shift } = options;
  const values = reactive<ShiftFormValues>(shift ? shiftToFormValues(shift, zone) : newShiftValues(options.day, options.stationId, options.startTime));
  const busy = ref(false);
  /** i18n key of the failed action, or null. */
  const errorKey = ref<string | null>(null);
  /** Sign-ups named by the failed action (capacity below sign-ups, delete with sign-ups), or null. */
  const errorCount = ref<number | null>(null);

  const result = computed(() => validateShiftForm(values, zone));
  const canSave = computed(() => result.value.input !== null && !busy.value);
  /** Errors worth showing: an unchosen station and an empty date stay silent (the save button is disabled meanwhile). */
  const shownErrors = computed(() => {
    const shown = { ...result.value.errors };
    delete shown.stationId;
    if (!values.date) {
      delete shown.date;
    }
    return shown;
  });

  /** The end lies on another day than the start (checkbox). Off: the end date is the start date. */
  const endsOtherDay = ref(shift ? values.endDate !== values.date : false);

  // The end date follows the start date while the checkbox is off; with it on, an end date equal to the start follows too.
  watch(() => values.date, (date, previous) => {
    if (!endsOtherDay.value || values.endDate === '' || values.endDate === previous) {
      values.endDate = date;
    }
  }, { flush: 'sync' });
  watch(endsOtherDay, (on) => {
    if (!on) {
      values.endDate = values.date;
    }
  }, { flush: 'sync' });

  /** Resolves to the saved shift, or null when the save was refused or failed (`errorKey` says why). */
  async function save(): Promise<ShiftDto | null> {
    const input = result.value.input;
    if (!input || busy.value) {
      return null;
    }
    busy.value = true;
    errorKey.value = null;
    errorCount.value = null;
    try {
      if (shift) {
        return await api.update(eventId, shift.id, { startsAt: input.startsAt, endsAt: input.endsAt, capacity: input.capacity });
      }
      return await api.create(eventId, input);
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      errorCount.value = errorCountOf(err);
      return null;
    }
    finally {
      busy.value = false;
    }
  }

  /** Deletes the shift in edit mode; false when refused (`errorKey` says why). */
  async function remove(): Promise<boolean> {
    if (!shift || busy.value) {
      return false;
    }
    busy.value = true;
    errorKey.value = null;
    errorCount.value = null;
    try {
      await api.remove(eventId, shift.id);
      return true;
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      errorCount.value = errorCountOf(err);
      return false;
    }
    finally {
      busy.value = false;
    }
  }

  return { values, endsOtherDay, busy, errorKey, errorCount, canSave, shownErrors, save, remove };
}
