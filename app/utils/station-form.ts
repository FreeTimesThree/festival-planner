import { computed, reactive, ref } from 'vue'
import { STATION_KIND } from '#shared/domain'
import type { SlotStationAddInput, SlotStationDto, StationDto } from '~/composables/api-types'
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

/** Checks the add-station form (rules of `stationInputSchema` and `requiredSchema`, compared in the tests). */
export function validateStationAdd(values: StationAddValues): StationAddResult {
  const errors: StationAddResult['errors'] = {}
  const required = parseRequired(values.required)
  if ('error' in required) errors.required = required.error
  const name = values.name.trim()
  const location = values.location.trim()
  const description = values.description.trim()
  if (values.isNew) {
    if (name === '') errors.name = 'nameRequired'
    else if (name.length > 100) errors.name = 'nameTooLong'
    if (location.length > 200) errors.location = 'locationTooLong'
    if (description.length > 2000) errors.description = 'descriptionTooLong'
  }
  else if (values.stationId === '') {
    errors.stationId = 'stationRequired'
  }
  if (Object.keys(errors).length > 0 || !('value' in required)) return { input: null, errors }
  if (!values.isNew) return { input: { stationId: values.stationId, required: required.value }, errors }
  return {
    input: {
      newStation: { name, ...(location ? { location } : {}), ...(description ? { description } : {}) },
      required: required.value,
    },
    errors,
  }
}

/** Stations of the event that can still be added to the shift: normal ones not yet in it (the floater is built in). */
export function availableStations(eventStations: readonly StationDto[], inShift: readonly Pick<StationDto, 'id'>[]): StationDto[] {
  const taken = new Set(inShift.map(s => s.id))
  return eventStations.filter(s => s.kind !== STATION_KIND.FLOATER && !taken.has(s.id))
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
