import { computed, reactive, ref } from 'vue';
import { LOCALE, isInstantInRange, isLocale, type Locale } from '#shared/domain';
import { instantToLocal, localToInstant } from '#shared/time';
import type { EventCreateInput, EventDto } from '~/composables/api-types';
import { errorMessageKey } from './error-message-key';

/** Default event zone; shown next to the date fields. */
export const EVENT_ZONE = 'Europe/Berlin';

export interface EventFormValues {
  name: string
  /** YYYY-MM-DD from the native date input (empty while unset). */
  startDate: string
  endDate: string
  /**
   * Optional HH:MM from the native time inputs, empty = whole-day default (no checkbox: the native input cannot show
   * 24:00): an empty start time means 00:00 of the start day, an empty end time means the end of the end day (24:00).
   * Each field can be filled on its own.
   */
  startTime: string
  endTime: string
  locales: Locale[]
  defaultLocale: Locale
}

export type EventFormField = 'name' | 'startDate' | 'endDate' | 'locales' | 'defaultLocale';

export interface EventFormResult {
  /** The request body, set only when everything is valid. */
  input: EventCreateInput | null
  /** i18n key below `events.error.` per field (the part after `event.` of the schema message). */
  errors: Partial<Record<EventFormField, string>>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function toInstant(date: string, time: string): string | null {
  if (!DATE.test(date)) {
    return null;
  }
  try {
    const instant = localToInstant(date, time, EVENT_ZONE);
    return isInstantInRange(instant) ? instant.toISOString() : null;
  }
  catch {
    return null;
  }
}

/** Start and end instants of the form values (null when unparseable); empty times fall back to 00:00 / 24:00. */
function instantsOf(values: EventFormValues): { startsAt: string | null, endsAt: string | null } {
  return {
    startsAt: toInstant(values.startDate, values.startTime === '' ? '00:00' : values.startTime),
    endsAt: toInstant(values.endDate, values.endTime === '' ? '24:00' : values.endTime),
  };
}

/**
 * Stored instants to the form fields (for the edit form): a start at 00:00 leaves the start time empty, an end at 00:00
 * (the end of the previous day) leaves the end time empty and the end day is the day before; other times are filled in.
 */
export function instantsToFormValues(startsAt: string, endsAt: string, zone: string = EVENT_ZONE):
Pick<EventFormValues, 'startDate' | 'endDate' | 'startTime' | 'endTime'> {
  const start = instantToLocal(new Date(startsAt), zone);
  const end = instantToLocal(new Date(endsAt), zone);
  const startTime = start.time === '00:00' ? '' : start.time;
  if (end.time === '00:00') {
    const lastDay = instantToLocal(new Date(new Date(endsAt).getTime() - 1), zone);
    return { startDate: start.date, endDate: lastDay.date, startTime, endTime: '' };
  }
  return { startDate: start.date, endDate: end.date, startTime, endTime: end.time };
}

/**
 * Start and end in the event zone: whole days (default) give 00:00 of the start day and 24:00 of the end day, else the
 * given times; a one-day event has the same start and end date of the start day, end = end of the end day (24:00, i.e. 00:00 of the next day), both in the event zone;
 * The rules mirror `eventInputSchema` (`#shared/schemas`), which is not
 * imported here: its Zod build puts `http://[${e}]` and json-schema.org URLs into the bundle, which `pnpm check:build`
 * rejects. `tests/frontend/events.test.ts` compares this function with the schema on sample inputs; the server validates for real.
 */
export function validateEventForm(values: EventFormValues): EventFormResult {
  const { startsAt, endsAt } = instantsOf(values);
  const errors: EventFormResult['errors'] = {};
  const name = values.name.trim();
  if (name === '') {
    errors.name = 'nameRequired';
  }
  else if (name.length > 100) {
    errors.name = 'nameTooLong';
  }
  if (!startsAt) {
    errors.startDate = 'dateTimeInvalid';
  }
  if (!endsAt) {
    errors.endDate = 'dateTimeInvalid';
  }
  if (values.locales.length === 0) {
    errors.locales = 'localesRequired';
  }
  else if (!values.locales.every(isLocale)) {
    errors.locales = 'localeUnsupported';
  }
  if (!isLocale(values.defaultLocale)) {
    errors.defaultLocale = 'defaultLocaleInvalid';
  }

  if (Object.keys(errors).length === 0 && startsAt && endsAt) {
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      errors.endDate = 'endBeforeStart';
    }
    else if (!values.locales.includes(values.defaultLocale)) {
      errors.defaultLocale = 'defaultLocaleNotInLocales';
    }
  }
  if (Object.keys(errors).length > 0 || !startsAt || !endsAt) {
    return { input: null, errors };
  }
  return {
    input: { name: values.name, startsAt, endsAt, locales: [...new Set(values.locales)], defaultLocale: values.defaultLocale },
    errors,
  };
}

/** Errors worth showing while typing: "required" style errors of untouched, empty fields stay silent (the button stays disabled). */
export function visibleErrors(values: EventFormValues, errors: EventFormResult['errors']): EventFormResult['errors'] {
  const shown = { ...errors };
  if (values.name.trim() === '') {
    delete shown.name;
  }
  if (!values.startDate) {
    delete shown.startDate;
  }
  if (!values.endDate) {
    delete shown.endDate;
  }
  return shown;
}

export interface EventFormApi {
  create: (input: EventCreateInput) => Promise<Pick<EventDto, 'id'>>
}

const EMPTY_VALUES: EventFormValues = {
  name: '', startDate: '', endDate: '', startTime: '', endTime: '', locales: [LOCALE.DE, LOCALE.EN], defaultLocale: LOCALE.DE,
};

/** The form values of a stored event (for the edit form), dates and times in the event's zone. */
export function eventToFormValues(event: Pick<EventDto, 'name' | 'startsAt' | 'endsAt' | 'timezone' | 'locales' | 'defaultLocale'>): EventFormValues {
  return {
    name: event.name,
    ...instantsToFormValues(event.startsAt, event.endsAt, event.timezone),
    locales: [...event.locales],
    defaultLocale: event.defaultLocale,
  };
}

/** State and save action of the event form; `create` is the submit call (creating, or updating in the edit form). */
export function createEventForm(api: EventFormApi, initial: EventFormValues = EMPTY_VALUES) {
  const values = reactive<EventFormValues>({ ...initial, locales: [...initial.locales] });
  const busy = ref(false);
  /** i18n key of the failed save, or null. */
  const errorKey = ref<string | null>(null);

  const result = computed(() => validateEventForm(values));
  const canSave = computed(() => result.value.input !== null && !busy.value);
  const shownErrors = computed(() => visibleErrors(values, result.value.errors));

  /** Adds or removes a language; the default moves to the first remaining one when it is removed. */
  function toggleLocale(locale: Locale, on: boolean) {
    const rest = values.locales.filter(l => l !== locale);
    values.locales = on ? [...rest, locale].sort() : rest;
    if (!values.locales.includes(values.defaultLocale) && values.locales.length > 0) {
      values.defaultLocale = values.locales[0]!;
    }
  }

  /** Resolves to the saved event's id, or null when the save was refused or failed (`errorKey` says why). */
  async function save(): Promise<string | null> {
    const input = result.value.input;
    if (!input || busy.value) {
      return null;
    }
    busy.value = true;
    errorKey.value = null;
    try {
      return (await api.create(input)).id;
    }
    catch (err) {
      errorKey.value = errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined);
      return null;
    }
    finally {
      busy.value = false;
    }
  }

  return { values, busy, errorKey, canSave, shownErrors, toggleLocale, save };
}
