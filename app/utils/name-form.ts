import { computed, ref } from 'vue';
import { errorMessageKey } from './error-message-key';

/** Longest name; mirrors `personNameSchema` in `shared/schemas/person.ts`. */
const NAME_MAX_LENGTH = 100;

/**
 * Trims the name and checks it; `errorKey` is an i18n key, null when valid. The rules mirror `personNameSchema`
 * (`#shared/schemas`), which is not imported here: its Zod build puts `http://[${e}]` and json-schema.org URLs into
 * the bundle, which `pnpm check:build` rejects. `tests/frontend/name-form.test.ts` compares this function with the
 * schema on sample inputs; the server validates for real.
 */
export function validatePersonName(raw: string): { value: string, errorKey: string | null } {
  const value = raw.trim();
  if (value === '') {
    return { value, errorKey: 'profile.nameForm.error.nameRequired' };
  }
  if (value.length > NAME_MAX_LENGTH) {
    return { value, errorKey: 'profile.nameForm.error.nameTooLong' };
  }
  return { value, errorKey: null };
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
  const value = ref(options.name ?? '');
  const busy = ref(false);
  const serverErrorKey = ref<string | null>(null);
  const check = computed(() => validatePersonName(value.value));
  /** An empty field stays silent until the user typed something (the save button is disabled meanwhile). */
  const shownErrorKey = computed(() => (value.value === '' ? null : check.value.errorKey));
  const canSave = computed(() => check.value.errorKey === null && !busy.value);

  /** True when saved and the session person is refreshed; `serverErrorKey` says why not. */
  async function submit(): Promise<boolean> {
    if (!canSave.value) {
      return false;
    }
    busy.value = true;
    serverErrorKey.value = null;
    try {
      await options.save(check.value.value);
      await options.refresh();
      return true;
    }
    catch (err) {
      serverErrorKey.value = errorMessageKey((err as { code?: string } | null)?.code);
      return false;
    }
    finally {
      busy.value = false;
    }
  }

  return { value, busy, serverErrorKey, shownErrorKey, canSave, submit };
}
