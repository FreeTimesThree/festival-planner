import { computed, reactive, ref } from 'vue';
import type { StationCreateInput, StationDto, StationUpdateInput } from '~/composables/api-types';
import { errorMessageKey } from './error-message-key';

/** Name, place and description of a station as typed (`StationDetailsField` names the fields). */
export interface StationDetails {
  name: string
  location: string
  description: string
}

export type StationDetailsField = keyof StationDetails;
export type StationDetailsErrors = Partial<Record<StationDetailsField, string>>;

/**
 * Trims the fields and checks them with the rules of `stationInputSchema` (compared in the tests).
 * Returns the trimmed values and the i18n key below `stations.error.` per field that is wrong.
 */
export function validateStationDetails(details: StationDetails): { values: StationDetails, errors: StationDetailsErrors } {
  const values = { name: details.name.trim(), location: details.location.trim(), description: details.description.trim() };
  const errors: StationDetailsErrors = {};
  if (values.name === '') {
    errors.name = 'nameRequired';
  }
  else if (values.name.length > 100) {
    errors.name = 'nameTooLong';
  }
  if (values.location.length > 200) {
    errors.location = 'locationTooLong';
  }
  if (values.description.length > 2000) {
    errors.description = 'descriptionTooLong';
  }
  return { values, errors };
}

/** Create body of a station from checked values: empty optional fields are left out. */
export function newStationInput(values: StationDetails): StationCreateInput {
  return {
    name: values.name,
    ...(values.location ? { location: values.location } : {}),
    ...(values.description ? { description: values.description } : {}),
  };
}

const errorKeyOf = (err: unknown) => errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined);

export interface StationDetailsApi {
  create: (eventId: string, input: StationCreateInput) => Promise<StationDto>
  update: (eventId: string, stationId: string, input: StationUpdateInput) => Promise<StationDto>
}

export interface StationDetailsOptions {
  eventId: string
  /** The station to edit, or null to create one. */
  station: StationDto | null
  api: StationDetailsApi
}

/** State and save of the station form (name, place, description): creates a station or updates an existing one. */
export function createStationDetailsForm(options: StationDetailsOptions) {
  const values = reactive<StationDetails>({
    name: options.station?.name ?? '',
    location: options.station?.location ?? '',
    description: options.station?.description ?? '',
  });
  const busy = ref(false);
  const errorKey = ref<string | null>(null);
  const result = computed(() => validateStationDetails(values));
  const canSave = computed(() => Object.keys(result.value.errors).length === 0 && !busy.value);
  /** An empty name of a new station stays silent until the user types (the save button is disabled meanwhile). */
  const shownErrors = computed(() => {
    const shown = { ...result.value.errors };
    if (!values.name && shown.name === 'nameRequired') {
      delete shown.name;
    }
    return shown;
  });

  /** The saved station, or null when invalid or refused (`errorKey` says why). An empty place or description clears it. */
  async function save(): Promise<StationDto | null> {
    if (!canSave.value) {
      return null;
    }
    const checked = result.value.values;
    busy.value = true;
    errorKey.value = null;
    try {
      return options.station
        ? await options.api.update(options.eventId, options.station.id, checked)
        : await options.api.create(options.eventId, newStationInput(checked));
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      return null;
    }
    finally {
      busy.value = false;
    }
  }

  return { values, busy, errorKey, canSave, shownErrors, save };
}

export interface StationRemovalApi {
  remove: (eventId: string, stationId: string) => Promise<unknown>
}

/** Removal of stations from the station list: one station at a time waits for the in-page confirmation. */
export function createStationRemoval(options: { eventId: string, api: StationRemovalApi }) {
  /** Id of the station whose removal waits for confirmation, or null. */
  const confirmingId = ref<string | null>(null);
  const busy = ref(false);
  const errorKey = ref<string | null>(null);

  /** Asks for confirmation of the station with this id; null withdraws the question. */
  function ask(stationId: string | null) {
    confirmingId.value = stationId;
    errorKey.value = null;
  }

  /** True when removed; the question is closed either way, `errorKey` says why it failed. */
  async function remove(stationId: string): Promise<boolean> {
    if (busy.value) {
      return false;
    }
    busy.value = true;
    errorKey.value = null;
    try {
      await options.api.remove(options.eventId, stationId);
      return true;
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      return false;
    }
    finally {
      confirmingId.value = null;
      busy.value = false;
    }
  }

  return { confirmingId, busy, errorKey, ask, remove };
}
