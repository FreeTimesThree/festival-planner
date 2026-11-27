<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { EventDto, ShiftDto, StationDto } from '~/composables/api-types'
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control'
import { createShiftForm } from '~/utils/shift-form'

// Dialog to add, edit or delete a shift. Modal on the desktop, bottom sheet on the phone. The hosting page mounts it
// (`v-if`) and refreshes its data on `saved`. State and decisions live in `createShiftForm` (`~/utils/shift-form`).
const props = defineProps<{
  event: Pick<EventDto, 'id' | 'timezone'>
  /** The clicked or target day, YYYY-MM-DD in the event zone. */
  day: string
  stations: StationDto[]
  /** Preselected station of a new shift. */
  stationId?: string
  /** Proposed start time (HH:MM) of a new shift. */
  startTime?: string
  /** Set: edit mode (update and delete); the station is fixed. */
  shift?: ShiftDto
}>()
const emit = defineEmits<{ saved: [shift: ShiftDto | null], cancelled: [] }>()

const flow = createShiftForm({
  eventId: props.event.id,
  zone: props.event.timezone,
  day: props.day,
  stationId: props.stationId,
  startTime: props.startTime,
  shift: props.shift,
  api: useShiftApi(),
})
const { values, endsOtherDay } = flow

const dialog = ref<HTMLDialogElement | null>(null)
const confirmDelete = ref(false)
let finished = false

onMounted(() => openDialog(dialog.value))

function finish(event: 'saved' | 'cancelled', shift: ShiftDto | null = null) {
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

      <label for="shift-station">{{ $t('shifts.dialog.station') }}</label>
      <select
        id="shift-station"
        v-model="values.stationId"
        :disabled="shift !== undefined"
        data-test="station"
      >
        <option
          value=""
          disabled
        >
          {{ $t('shifts.dialog.chooseStation') }}
        </option>
        <option
          v-for="s in stations"
          :key="s.id"
          :value="s.id"
        >
          {{ s.name }}
        </option>
      </select>

      <div class="row">
        <div class="field">
          <label for="shift-date">{{ $t('shifts.dialog.date') }}</label>
          <input
            id="shift-date"
            v-model="values.date"
            type="date"
            required
            data-test="date"
          >
        </div>
        <div class="field">
          <label for="shift-start">{{ $t('shifts.dialog.startTime') }}</label>
          <input
            id="shift-start"
            v-model="values.startTime"
            type="time"
            data-test="start-time"
          >
        </div>
      </div>
      <div class="row">
        <div class="field">
          <label for="shift-end-date">{{ $t('shifts.dialog.endDate') }}</label>
          <input
            id="shift-end-date"
            v-model="values.endDate"
            type="date"
            :disabled="!endsOtherDay"
            data-test="end-date"
          >
        </div>
        <div class="field">
          <label for="shift-end">{{ $t('shifts.dialog.endTime') }}</label>
          <input
            id="shift-end"
            v-model="values.endTime"
            type="time"
            data-test="end-time"
          >
        </div>
      </div>
      <label class="check">
        <input
          v-model="endsOtherDay"
          type="checkbox"
          data-test="ends-other-day"
        >
        {{ $t('shifts.dialog.endsOtherDay') }}
      </label>
      <p class="text-muted text-sm">
        {{ $t('shifts.dialog.timeHint') }}
      </p>
      <p class="text-muted text-sm">
        {{ $t('shifts.dialog.zone', { zone: event.timezone }) }}
      </p>
      <p
        v-if="flow.shownErrors.value.date || flow.shownErrors.value.startTime || flow.shownErrors.value.endDate || flow.shownErrors.value.endTime"
        class="error"
        data-test="time-error"
      >
        {{ $t(`shifts.error.${flow.shownErrors.value.date ?? flow.shownErrors.value.startTime ?? flow.shownErrors.value.endDate ?? flow.shownErrors.value.endTime}`) }}
      </p>

      <label for="shift-capacity">{{ $t('shifts.dialog.capacity') }}</label>
      <input
        id="shift-capacity"
        v-model="values.capacity"
        type="number"
        min="1"
        max="1000"
        step="1"
        inputmode="numeric"
        data-test="capacity"
      >
      <p
        v-if="flow.shownErrors.value.capacity"
        class="error"
        data-test="capacity-error"
      >
        {{ $t(`shifts.error.${flow.shownErrors.value.capacity}`) }}
      </p>

      <p
        v-if="flow.errorKey.value"
        class="error"
        role="alert"
        data-test="error"
      >
        {{ $t(flow.errorKey.value, { count: flow.errorCount.value ?? 0 }) }}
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

.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.field {
  flex: 1 1 8rem;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
}

.check {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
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
input[type='number'],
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
