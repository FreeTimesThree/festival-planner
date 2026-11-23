import { computed, reactive, ref, watch } from 'vue'
import { isInstantInRange, type Locale } from '#shared/domain'
import { instantToLocal, localToInstant } from '#shared/time'
import type { SlotCopyInput, SlotCreateInput, SlotDto, SlotUpdateInput } from '~/composables/api-types'
import { dayAfter } from './calendar-days'
import { errorMessageKey } from './error-message-key'
import { copySlotName, defaultSlotName } from './slot-names'

export interface SlotFormValues {
  /** YYYY-MM-DD of the day the shift starts (native date input). */
  date: string
  /** HH:MM, empty = 00:00. */
  startTime: string
  /**
   * HH:MM, empty = 24:00 (00:00 of the next day) of the date: the native time input cannot show 24:00, so an empty
   * field means the end of the day, the same mechanism as in the event form. A shift therefore ends on its start day.
   */
  endTime: string
  /** Empty = the default name `<date> 9.00-13.30`. */
  name: string
}

export type SlotFormField = 'name' | 'date' | 'startTime' | 'endTime'

export interface SlotFormResult {
  /** The request body, set only when everything is valid. */
  input: SlotCreateInput | null
  /** i18n key below `shifts.error.` per field (the part after `slot.` of the schema message). */
  errors: Partial<Record<SlotFormField, string>>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function toInstant(date: string, time: string, zone: string): Date | null {
  if (!DATE.test(date)) return null
  try {
    const instant = localToInstant(date, time, zone)
    return isInstantInRange(instant) ? instant : null
  }
  catch {
    return null
  }
}

/** The name that is stored: the typed one, or the default name when the field is empty. */
export function effectiveName(values: SlotFormValues, locale: Locale): string {
  const typed = values.name.trim()
  if (typed !== '') return typed
  return defaultSlotName(values.date, values.startTime || '00:00', values.endTime || '24:00', locale)
}

/**
 * Start and end in the event zone from the form values. The rules mirror `slotInputSchema` (`#shared/schemas`), which
 * is not imported here: its Zod build would put Zod-internal URLs into the bundle, which `pnpm check:build` rejects.
 * `tests/frontend/slots.test.ts` compares this function with the schema on sample inputs; the server validates for real.
 */
export function validateSlotForm(values: SlotFormValues, locale: Locale, zone: string): SlotFormResult {
  const errors: SlotFormResult['errors'] = {}
  const startsAt = toInstant(values.date, values.startTime || '00:00', zone)
  const endsAt = toInstant(values.date, values.endTime || '24:00', zone)
  if (!DATE.test(values.date)) errors.date = 'dateTimeInvalid'
  else if (!startsAt) errors.startTime = 'dateTimeInvalid'
  else if (!endsAt) errors.endTime = 'dateTimeInvalid'
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) errors.endTime = 'endBeforeStart'
  if (!errors.date && !errors.startTime && !errors.endTime) {
    const name = effectiveName(values, locale)
    if (name.length > 100) errors.name = 'nameTooLong'
  }
  if (Object.keys(errors).length > 0 || !startsAt || !endsAt) return { input: null, errors }
  return { input: { name: effectiveName(values, locale), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }, errors }
}

/** Date and times of a stored shift in the zone; an end at 00:00 of the next day reads `24:00`. */
export function slotLocalTimes(slot: Pick<SlotDto, 'startsAt' | 'endsAt'>, zone: string): { date: string, startTime: string, endTime: string } {
  const start = instantToLocal(new Date(slot.startsAt), zone)
  const end = instantToLocal(new Date(slot.endsAt), zone)
  const endsAtMidnight = end.time === '00:00' && end.date === dayAfter(start.date)
  return { date: start.date, startTime: start.time, endTime: endsAtMidnight ? '24:00' : end.time }
}

/** Form values of a stored shift (edit mode): `24:00` becomes the empty end time. */
export function slotToFormValues(slot: SlotDto, zone: string): SlotFormValues {
  const t = slotLocalTimes(slot, zone)
  return { date: t.date, startTime: t.startTime, endTime: t.endTime === '24:00' ? '' : t.endTime, name: slot.name }
}

/** Prefilled values of "add shift" on a day: 00:00 to 24:00 and the default name. */
export function newSlotValues(day: string, locale: Locale): SlotFormValues {
  return { date: day, startTime: '00:00', endTime: '', name: defaultSlotName(day, '00:00', '24:00', locale) }
}

/** The end time (empty = 24:00) a copy of the source gets when it starts at `date` `startTime`: same length as the source. */
export function copyEndTime(source: Pick<SlotDto, 'startsAt' | 'endsAt'>, date: string, startTime: string, zone: string): string {
  const start = toInstant(date, startTime || '00:00', zone)
  if (!start) return ''
  const length = new Date(source.endsAt).getTime() - new Date(source.startsAt).getTime()
  const end = instantToLocal(new Date(start.getTime() + length), zone)
  return end.time === '00:00' && end.date === dayAfter(date) ? '' : end.time
}

/** Shifts of other days, the ones the copy offer lists (sorted by start). */
export function copyCandidates(shifts: readonly SlotDto[], day: string, zone: string): SlotDto[] {
  return shifts
    .filter(s => instantToLocal(new Date(s.startsAt), zone).date !== day)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
}

export interface SlotFormApi {
  create: (eventId: string, input: SlotCreateInput) => Promise<SlotDto>
  update: (eventId: string, slotId: string, input: SlotUpdateInput) => Promise<SlotDto>
  remove: (eventId: string, slotId: string) => Promise<unknown>
  copy: (eventId: string, slotId: string, input: SlotCopyInput) => Promise<SlotDto>
}

export interface SlotFormOptions {
  eventId: string
  zone: string
  locale: () => Locale
  /** The clicked or target day (YYYY-MM-DD in the zone). */
  day: string
  /** All shifts of the event; the ones on other days are offered for copying. */
  shifts: readonly SlotDto[]
  /** Set in edit mode. */
  shift?: SlotDto
  api: SlotFormApi
}

const errorKeyOf = (err: unknown) => errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined)

/** State and actions of the shift dialog (create, copy, edit, delete). */
export function createSlotForm(options: SlotFormOptions) {
  const { eventId, zone, api, shift } = options
  const values = reactive<SlotFormValues>(shift ? slotToFormValues(shift, zone) : newSlotValues(options.day, options.locale()))
  const busy = ref(false)
  /** i18n key of the failed action, or null. */
  const errorKey = ref<string | null>(null)
  /** True once the name was typed by hand (and not cleared again): it then stops following date and times. */
  const nameEdited = ref(shift !== undefined)
  const copySource = ref<SlotDto | null>(null)
  const copyStations = ref(true)
  const candidates = shift ? [] : copyCandidates(options.shifts, options.day, zone)

  const result = computed(() => validateSlotForm(values, options.locale(), zone))
  const canSave = computed(() => result.value.input !== null && !busy.value)
  /** Errors worth showing: an invalid date stays silent while the field is empty. */
  const shownErrors = computed(() => {
    const shown = { ...result.value.errors }
    if (!values.date) delete shown.date
    return shown
  })

  function followingName(): string {
    const source = copySource.value
    if (!source) return defaultSlotName(values.date, values.startTime || '00:00', values.endTime || '24:00', options.locale())
    const t = slotLocalTimes(source, zone)
    return copySlotName({
      sourceName: source.name,
      sourceDefaultName: defaultSlotName(t.date, t.startTime, t.endTime, options.locale()),
      targetDate: values.date,
      startTime: values.startTime || '00:00',
      endTime: values.endTime || '24:00',
      locale: options.locale(),
    })
  }

  // Sync flush: the name and the copy's end time follow a change at once, also in tests without a tick.
  watch(() => [values.date, values.startTime, values.endTime, copySource.value] as const, () => {
    if (copySource.value) values.endTime = copyEndTime(copySource.value, values.date, values.startTime, zone)
    if (!nameEdited.value) values.name = followingName()
  }, { flush: 'sync' })

  /** Typing a name stops the automatic name; clearing it lets the default name follow again. */
  function setName(name: string) {
    values.name = name
    nameEdited.value = name !== ''
    if (!nameEdited.value) values.name = followingName()
  }

  /** Chooses the copy source (null = a new shift): the day stays, times and name are prefilled from the source. */
  function chooseSource(id: string | null) {
    const source = candidates.find(s => s.id === id) ?? null
    if (source) {
      const t = slotLocalTimes(source, zone)
      nameEdited.value = false
      values.startTime = t.startTime
      copySource.value = source
    }
    else {
      copySource.value = null
    }
    // The watcher fills the end time and the name; a plain new shift keeps what is entered.
  }

  /** Resolves to the saved shift, or null when the save was refused or failed (`errorKey` says why). */
  async function save(): Promise<SlotDto | null> {
    const input = result.value.input
    if (!input || busy.value) return null
    busy.value = true
    errorKey.value = null
    try {
      if (shift) return await api.update(eventId, shift.id, input)
      const source = copySource.value
      if (source) {
        return await api.copy(eventId, source.id, { targetStartsAt: input.startsAt, name: input.name, copyStations: copyStations.value })
      }
      return await api.create(eventId, input)
    }
    catch (err) {
      errorKey.value = errorKeyOf(err)
      return null
    }
    finally {
      busy.value = false
    }
  }

  /** Deletes the shift in edit mode; false when refused (`errorKey` says why). */
  async function remove(): Promise<boolean> {
    if (!shift || busy.value) return false
    busy.value = true
    errorKey.value = null
    try {
      await api.remove(eventId, shift.id)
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

  return { values, busy, errorKey, canSave, shownErrors, candidates, copySource, copyStations, setName, chooseSource, save, remove }
}
