import { computed, reactive, ref } from 'vue'
import { STATION_KIND } from '#shared/domain'
import type { SlotStationAddInput, SlotStationDto, StationCreateInput, StationDto, StationUpdateInput } from '~/composables/api-types'
import { errorMessageKey } from './error-message-key'

const REQUIRED_MAX = 1000

/**
 * Number of helpers needed from the text of a number field. The rules mirror `requiredSchema` (`#shared/schemas`):
 * a whole number from 1 to 1000. Zod is not imported here (its build puts Zod-internal URLs into the bundle, which
 * `pnpm check:build` rejects); `tests/frontend/stations.test.ts` compares this function with the schema.
 * Returns the number, or the i18n key below `stations.error.` of the problem.
 */
export function parseRequired(text: string | number): { value: number } | { error: 'requiredInvalid' | 'requiredTooLow' | 'requiredTooHigh' } {
  const raw = String(text).trim()
  if (!/^-?\d+$/.test(raw)) return { error: 'requiredInvalid' }
  const value = Number(raw)
  if (value < 1) return { error: 'requiredTooLow' }
  if (value > REQUIRED_MAX) return { error: 'requiredTooHigh' }
  return { value }
}

export interface StationAddValues {
  /** Id of the chosen existing station; empty while none is chosen. */
  stationId: string
  /** True: the fields below create a new station. */
  isNew: boolean
  name: string
  location: string
  description: string
  /** Text of the number field. */
  required: string
}

export type StationAddField = 'stationId' | 'name' | 'location' | 'description' | 'required'

export interface StationAddResult {
  /** The request body, set only when everything is valid. */
  input: SlotStationAddInput | null
  /** i18n key below `stations.error.` per field. */
  errors: Partial<Record<StationAddField, string>>
}

/** Name, place and description of a station as typed (`StationDetailsField` names the fields). */
export interface StationDetails {
  name: string
  location: string
  description: string
}

export type StationDetailsField = keyof StationDetails
export type StationDetailsErrors = Partial<Record<StationDetailsField, string>>

/**
 * Trims the fields and checks them with the rules of `stationInputSchema` (compared in the tests).
 * Returns the trimmed values and the i18n key below `stations.error.` per field that is wrong.
 */
export function validateStationDetails(details: StationDetails): { values: StationDetails, errors: StationDetailsErrors } {
  const values = { name: details.name.trim(), location: details.location.trim(), description: details.description.trim() }
  const errors: StationDetailsErrors = {}
  if (values.name === '') errors.name = 'nameRequired'
  else if (values.name.length > 100) errors.name = 'nameTooLong'
  if (values.location.length > 200) errors.location = 'locationTooLong'
  if (values.description.length > 2000) errors.description = 'descriptionTooLong'
  return { values, errors }
}

/** Create body of a station from checked values: empty optional fields are left out. */
export function newStationInput(values: StationDetails): StationCreateInput {
  return {
    name: values.name,
    ...(values.location ? { location: values.location } : {}),
    ...(values.description ? { description: values.description } : {}),
  }
}

/** Checks the add-station form (rules of `stationInputSchema` and `requiredSchema`, compared in the tests). */
export function validateStationAdd(values: StationAddValues): StationAddResult {
  const errors: StationAddResult['errors'] = {}
  const required = parseRequired(values.required)
  if ('error' in required) errors.required = required.error
  const details = validateStationDetails(values)
  if (values.isNew) Object.assign(errors, details.errors)
  else if (values.stationId === '') errors.stationId = 'stationRequired'
  if (Object.keys(errors).length > 0 || !('value' in required)) return { input: null, errors }
  if (!values.isNew) return { input: { stationId: values.stationId, required: required.value }, errors }
  return { input: { newStation: newStationInput(details.values), required: required.value }, errors }
}

/** Stations as managers list them: the floater is built in and not listed. */
export function listedStations(eventStations: readonly StationDto[]): StationDto[] {
  return eventStations.filter(s => s.kind !== STATION_KIND.FLOATER)
}

/** Stations of the event that can still be added to the shift: listed ones not yet in it. */
export function availableStations(eventStations: readonly StationDto[], inShift: readonly Pick<StationDto, 'id'>[]): StationDto[] {
  const taken = new Set(inShift.map(s => s.id))
  return listedStations(eventStations).filter(s => !taken.has(s.id))
}

const errorKeyOf = (err: unknown) => errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined)

export interface StationAddApi {
  addStation: (eventId: string, slotId: string, input: SlotStationAddInput) => Promise<SlotStationDto>
}

export interface StationAddOptions {
  eventId: string
  slotId: string
  available: readonly StationDto[]
  api: StationAddApi
}

/** State and save of the add-station dialog. Without free stations it starts in "new station" mode. */
export function createStationAddForm(options: StationAddOptions) {
  const values = reactive<StationAddValues>({
    stationId: '',
    isNew: options.available.length === 0,
    name: '',
    location: '',
    description: '',
    required: '1',
  })
  const busy = ref(false)
  /** i18n key of the failed save, or null. */
  const errorKey = ref<string | null>(null)
  const result = computed(() => validateStationAdd(values))
  const canSave = computed(() => result.value.input !== null && !busy.value)
  /** An unchosen station stays silent until the user tries (the save button is disabled meanwhile). */
  const shownErrors = computed(() => {
    const shown = { ...result.value.errors }
    if (shown.stationId) delete shown.stationId
    if (!values.name && shown.name === 'nameRequired') delete shown.name
    return shown
  })

  function setNew(isNew: boolean) {
    values.isNew = isNew
    errorKey.value = null
  }

  async function save(): Promise<SlotStationDto | null> {
    const input = result.value.input
    if (!input || busy.value) return null
    busy.value = true
    errorKey.value = null
    try {
      return await options.api.addStation(options.eventId, options.slotId, input)
    }
    catch (err) {
      errorKey.value = errorKeyOf(err)
      return null
    }
    finally {
      busy.value = false
    }
  }

  return { values, busy, errorKey, canSave, shownErrors, setNew, save }
}

export interface RequiredEditorApi {
  setRequired: (eventId: string, slotId: string, stationId: string, required: number) => Promise<unknown>
  removeStation: (eventId: string, slotId: string, stationId: string) => Promise<unknown>
}

export interface RequiredEditorOptions {
  eventId: string
  slotId: string
  stationId: string
  /** The stored number. */
  required: number
  api: RequiredEditorApi
}

/** State of one station row: the number edited inline (saved on confirm) and the removal. */
export function createRequiredEditor(options: RequiredEditorOptions) {
  const text = ref(String(options.required))
  const busy = ref(false)
  const errorKey = ref<string | null>(null)
  const parsed = computed(() => parseRequired(text.value))
  const changed = computed(() => 'value' in parsed.value && parsed.value.value !== options.required)
  const canSave = computed(() => changed.value && !busy.value)
  const invalidKey = computed(() => ('error' in parsed.value ? parsed.value.error : null))

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    errorKey.value = null
    try {
      await action()
      return true
    }
    catch (err) {
      errorKey.value = errorKeyOf(err)
      return false
    }
    finally {
      busy.value = false
    }
  }

  /** True when saved; false when invalid, unchanged or refused (`errorKey` says why). */
  async function save(): Promise<boolean> {
    const p = parsed.value
    if (!('value' in p) || !changed.value) return false
    return run(() => options.api.setRequired(options.eventId, options.slotId, options.stationId, p.value))
  }

  async function remove(): Promise<boolean> {
    return run(() => options.api.removeStation(options.eventId, options.slotId, options.stationId))
  }

  return { text, busy, errorKey, canSave, invalidKey, save, remove }
}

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
  })
  const busy = ref(false)
  const errorKey = ref<string | null>(null)
  const result = computed(() => validateStationDetails(values))
  const canSave = computed(() => Object.keys(result.value.errors).length === 0 && !busy.value)
  /** An empty name of a new station stays silent until the user types (the save button is disabled meanwhile). */
  const shownErrors = computed(() => {
    const shown = { ...result.value.errors }
    if (!values.name && shown.name === 'nameRequired') delete shown.name
    return shown
  })

  /** The saved station, or null when invalid or refused (`errorKey` says why). An empty place or description clears it. */
  async function save(): Promise<StationDto | null> {
    if (!canSave.value) return null
    const checked = result.value.values
    busy.value = true
    errorKey.value = null
    try {
      return options.station
        ? await options.api.update(options.eventId, options.station.id, checked)
        : await options.api.create(options.eventId, newStationInput(checked))
    }
    catch (err) {
      errorKey.value = errorKeyOf(err)
      return null
    }
    finally {
      busy.value = false
    }
  }

  return { values, busy, errorKey, canSave, shownErrors, save }
}

export interface StationRemovalApi {
  remove: (eventId: string, stationId: string) => Promise<unknown>
}

/** Removal of stations from the station list: one station at a time waits for the in-page confirmation. */
export function createStationRemoval(options: { eventId: string, api: StationRemovalApi }) {
  /** Id of the station whose removal waits for confirmation, or null. */
  const confirmingId = ref<string | null>(null)
  const busy = ref(false)
  const errorKey = ref<string | null>(null)

  /** Asks for confirmation of the station with this id; null withdraws the question. */
  function ask(stationId: string | null) {
    confirmingId.value = stationId
    errorKey.value = null
  }

  /** True when removed; the question is closed either way, `errorKey` says why it failed. */
  async function remove(stationId: string): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    errorKey.value = null
    try {
      await options.api.remove(options.eventId, stationId)
      return true
    }
    catch (err) {
      errorKey.value = errorKeyOf(err)
      return false
    }
    finally {
      confirmingId.value = null
      busy.value = false
    }
  }

  return { confirmingId, busy, errorKey, ask, remove }
}
