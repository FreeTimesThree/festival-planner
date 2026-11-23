<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { formatDate } from '#shared/time'
import type { Locale } from '#shared/domain'
import type { EventDto, SlotDto } from '~/composables/api-types'
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control'
import { createSlotForm } from '~/utils/slot-form'

// Dialog to add, copy or edit (and delete) a shift. Modal on the desktop, bottom sheet on the phone. The hosting page
// mounts it (`v-if`) and refreshes its data on `saved`. State and decisions live in `createSlotForm` (`~/utils/slot-form`).
const props = defineProps<{
  event: Pick<EventDto, 'id' | 'timezone'>
  /** The clicked or target day, YYYY-MM-DD in the event zone. */
  day: string
  /** All shifts of the event; the ones on other days can be copied. */
  shifts: SlotDto[]
  /** Set: edit mode (update and delete). */
  shift?: SlotDto
}>()
const emit = defineEmits<{ saved: [shift: SlotDto | null], cancelled: [] }>()

const { locale } = useI18n()
const loc = () => locale.value as Locale
const flow = createSlotForm({
  eventId: props.event.id,
  zone: props.event.timezone,
  locale: loc,
  day: props.day,
  shifts: props.shifts,
  shift: props.shift,
  api: useSlotApi(),
})
const { values } = flow

const dialog = ref<HTMLDialogElement | null>(null)
const confirmDelete = ref(false)
let finished = false

onMounted(() => openDialog(dialog.value))

function finish(event: 'saved' | 'cancelled', shift: SlotDto | null = null) {
  if (finished) return
  finished = true
  if (event === 'saved') emit('saved', shift)
  else emit('cancelled')
  closeDialog(dialog.value)
}

async function submit() {
  const saved = await flow.save()
  if (saved) finish('saved', saved)
}

async function remove() {
  if (await flow.remove()) finish('saved', null)
}

function onBackdrop(e: MouseEvent) {
  if (isBackdropClick(e)) finish('cancelled')
}

const sourceLabel = (s: SlotDto) => `${s.name} (${formatDate(new Date(s.startsAt), props.event.timezone, loc())})`
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    data-test="dialog"
    aria-labelledby="shift-dialog-title"
    @cancel.prevent="finish('cancelled')"
    @close="finish('cancelled')"
    @click="onBackdrop"
  >
    <form
      class="stack"
      data-test="form"
      autocomplete="off"
      @submit.prevent="submit"
    >
      <h2
        id="shift-dialog-title"
        class="h3"
      >
        {{ shift ? $t('shifts.dialog.titleEdit') : $t('shifts.dialog.titleNew') }}
      </h2>

      <fieldset
        v-if="flow.candidates.length > 0"
        class="stack"
        data-test="copy-offer"
      >
        <legend>{{ $t('shifts.dialog.copyTitle') }}</legend>
        <label for="shift-source">{{ $t('shifts.dialog.copySource') }}</label>
        <select
          id="shift-source"
          data-test="source"
          :value="flow.copySource.value?.id ?? ''"
          @change="flow.chooseSource(($event.target as HTMLSelectElement).value || null)"
        >
          <option value="">
            {{ $t('shifts.dialog.copyNone') }}
          </option>
          <option
            v-for="s in flow.candidates"
            :key="s.id"
            :value="s.id"
          >
            {{ sourceLabel(s) }}
          </option>
        </select>
        <template v-if="flow.copySource.value">
          <p
            class="text-muted text-sm"
            data-test="source-name"
          >
            {{ $t('shifts.dialog.copyFrom', { name: flow.copySource.value.name }) }}
          </p>
          <label class="check">
            <input
              v-model="flow.copyStations.value"
              type="checkbox"
              data-test="copy-stations"
            >
            {{ $t('shifts.dialog.copyStations') }}
          </label>
        </template>
      </fieldset>

      <label for="shift-name">{{ $t('shifts.dialog.name') }}</label>
      <input
        id="shift-name"
        :value="values.name"
        type="text"
        maxlength="100"
        data-test="name"
        @input="flow.setName(($event.target as HTMLInputElement).value)"
      >
      <p
        v-if="flow.shownErrors.value.name"
        class="error"
      >
        {{ $t(`shifts.error.${flow.shownErrors.value.name}`) }}
      </p>

      <label for="shift-date">{{ $t('shifts.dialog.date') }}</label>
      <input
        id="shift-date"
        v-model="values.date"
        type="date"
        required
        data-test="date"
      >
      <label for="shift-start">{{ $t('shifts.dialog.startTime') }}</label>
      <input
        id="shift-start"
        v-model="values.startTime"
        type="time"
        data-test="start-time"
      >
      <label for="shift-end">{{ $t('shifts.dialog.endTime') }}</label>
      <input
        id="shift-end"
        v-model="values.endTime"
        type="time"
        :disabled="flow.copySource.value !== null"
        data-test="end-time"
      >
      <p class="text-muted text-sm">
        {{ flow.copySource.value ? $t('shifts.dialog.sameLength') : $t('shifts.dialog.timeHint') }}
      </p>
      <p class="text-muted text-sm">
        {{ $t('shifts.dialog.zone', { zone: event.timezone }) }}
      </p>
      <p
        v-if="flow.shownErrors.value.date || flow.shownErrors.value.startTime || flow.shownErrors.value.endTime"
        class="error"
        data-test="time-error"
      >
        {{ $t(`shifts.error.${flow.shownErrors.value.date ?? flow.shownErrors.value.startTime ?? flow.shownErrors.value.endTime}`) }}
      </p>

      <p
        v-if="flow.errorKey.value"
        class="error"
        role="alert"
        data-test="error"
      >
        {{ $t(flow.errorKey.value) }}
      </p>

      <div class="actions">
        <button
          type="submit"
          class="button"
          data-test="save"
          :disabled="!flow.canSave.value"
        >
          {{ $t('shifts.dialog.save') }}
        </button>
        <button
          type="button"
          class="button secondary"
          data-test="cancel"
          @click="finish('cancelled')"
        >
          {{ $t('shifts.dialog.cancel') }}
        </button>
        <template v-if="shift">
          <button
            v-if="!confirmDelete"
            type="button"
            class="button danger"
            data-test="delete"
            @click="confirmDelete = true"
          >
            {{ $t('shifts.dialog.delete') }}
          </button>
          <button
            v-else
            type="button"
            class="button danger"
            data-test="delete-confirm"
            :disabled="flow.busy.value"
            @click="remove"
          >
            {{ $t('shifts.dialog.deleteConfirm') }}
          </button>
        </template>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
/* Phone: bottom sheet */
.dialog {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-width: none;
  max-height: 90dvh;
  margin: 0;
  padding: var(--spacing-lg);
  padding-bottom: calc(var(--spacing-lg) + env(safe-area-inset-bottom, 0px));
  overflow-y: auto;
  border: 0;
  border-radius: var(--radius) var(--radius) 0 0;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-soft);
}

.dialog::backdrop {
  background: rgb(0 0 0 / 0.45);
}

/* Desktop: centred modal */
@media (min-width: 40rem) {
  .dialog {
    inset: 0;
    width: min(32rem, 100% - 2 * var(--spacing-lg));
    margin: auto;
    border-radius: var(--radius);
  }
}

.stack {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  border: 0;
  padding: 0;
  margin: 0;
}

input[type='text'],
input[type='date'],
input[type='time'],
select {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.check {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-height: var(--tap-target);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-lg);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text);
}

.button.danger {
  background: var(--color-danger);
  color: var(--color-on-primary);
}

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
