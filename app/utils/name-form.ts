import { computed, ref } from 'vue'
import { personNameSchema } from '#shared/schemas'
import { errorMessageKey } from './error-message-key'

/** i18n keys of the name form errors; the schema issue messages map to them. */
const ERROR_KEYS: Record<string, string> = {
  'person.nameRequired': 'profile.nameForm.error.nameRequired',
  'person.nameTooLong': 'profile.nameForm.error.nameTooLong',
}

/** Trims the name and checks it with `personNameSchema`; `errorKey` is an i18n key, null when valid. */
export function validatePersonName(raw: string): { value: string, errorKey: string | null } {
  const result = personNameSchema.safeParse(raw)
  if (result.success) {
    return { value: result.data, errorKey: null }
  }
  const message = result.error.issues[0]?.message ?? ''
  return { value: raw.trim(), errorKey: ERROR_KEYS[message] ?? ERROR_KEYS['person.nameRequired']! }
}

export interface NameFormOptions {
  /** The current name, or null while there is none. */
  name: string | null
  /** Saves the name on the server (`PATCH /api/me`). */
  save: (name: string) => Promise<unknown>
  /** Refreshes the session person after a successful save. */
  refresh: () => Promise<unknown>
}

/** State and save of the name form; the checks run on the trimmed value. */
export function createNameForm(options: NameFormOptions) {
  const value = ref(options.name ?? '')
  const busy = ref(false)
  const serverErrorKey = ref<string | null>(null)
  const check = computed(() => validatePersonName(value.value))
  /** An empty field stays silent until the user typed something (the save button is disabled meanwhile). */
  const shownErrorKey = computed(() => (value.value === '' ? null : check.value.errorKey))
  const canSave = computed(() => check.value.errorKey === null && !busy.value)

  /** True when saved and the session person is refreshed; `serverErrorKey` says why not. */
  async function submit(): Promise<boolean> {
    if (!canSave.value) {
      return false
    }
    busy.value = true
    serverErrorKey.value = null
    try {
      await options.save(check.value.value)
      await options.refresh()
      return true
    }
    catch (err) {
      serverErrorKey.value = errorMessageKey((err as { code?: string } | null)?.code)
      return false
    }
    finally {
      busy.value = false
    }
  }

  return { value, busy, serverErrorKey, shownErrorKey, canSave, submit }
}
