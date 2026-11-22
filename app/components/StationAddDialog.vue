<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { SlotStationDto, StationDto } from '~/composables/api-types'
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control'
import { createStationAddForm } from '~/utils/station-form'

// Dialog to add a station to a shift: an existing one of the event, or a new one, plus the number of helpers needed.
// The hosting page mounts it (`v-if`) and refreshes on `saved`. State and decisions live in `createStationAddForm`.
const props = defineProps<{
  eventId: string
  slotId: string
  /** Stations of the event that are not in the shift yet. */
  available: StationDto[]
}>()
const emit = defineEmits<{ saved: [station: SlotStationDto], cancelled: [] }>()

const flow = createStationAddForm({ eventId: props.eventId, slotId: props.slotId, available: props.available, api: useSlotApi() })
const { values } = flow

const dialog = ref<HTMLDialogElement | null>(null)
let finished = false

onMounted(() => openDialog(dialog.value))

function finish(event: 'saved' | 'cancelled', station: SlotStationDto | null = null) {
  if (finished) return
  finished = true
  if (event === 'saved' && station) emit('saved', station)
  else emit('cancelled')
  closeDialog(dialog.value)
}

async function submit() {
  const saved = await flow.save()
  if (saved) finish('saved', saved)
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
    aria-labelledby="station-dialog-title"
    @cancel.prevent="finish('cancelled')"
    @close="finish('cancelled')"
    @click="onBackdrop"
  >
    <form
      class="stack"
      data-test="form"
      @submit.prevent="submit"
    >
      <h2
        id="station-dialog-title"
        class="h3"
      >
        {{ $t('stations.dialog.title') }}
      </h2>

      <template v-if="!values.isNew">
        <label for="station-existing">{{ $t('stations.dialog.existing') }}</label>
        <select
          id="station-existing"
          v-model="values.stationId"
          data-test="existing"
        >
          <option value="">
            {{ $t('stations.dialog.choose') }}
          </option>
          <option
            v-for="s in available"
            :key="s.id"
            :value="s.id"
          >
            {{ s.name }}
          </option>
        </select>
        <button
          type="button"
          class="link"
          data-test="switch-new"
          @click="flow.setNew(true)"
        >
          {{ $t('stations.dialog.createNew') }}
        </button>
      </template>

      <template v-else>
        <label for="station-name">{{ $t('stations.dialog.name') }}</label>
        <input
          id="station-name"
          v-model="values.name"
          type="text"
          maxlength="100"
          data-test="name"
        >
        <p
          v-if="flow.shownErrors.value.name"
          class="error"
          data-test="name-error"
        >
          {{ $t(`stations.error.${flow.shownErrors.value.name}`) }}
        </p>
        <label for="station-location">{{ $t('stations.dialog.location') }}</label>
        <input
          id="station-location"
          v-model="values.location"
          type="text"
          maxlength="200"
          data-test="location"
        >
        <p
          v-if="flow.shownErrors.value.location"
          class="error"
        >
          {{ $t(`stations.error.${flow.shownErrors.value.location}`) }}
        </p>
        <label for="station-description">{{ $t('stations.dialog.description') }}</label>
        <textarea
          id="station-description"
          v-model="values.description"
          rows="3"
          maxlength="2000"
          data-test="description"
        />
        <p
          v-if="flow.shownErrors.value.description"
          class="error"
        >
          {{ $t(`stations.error.${flow.shownErrors.value.description}`) }}
        </p>
        <button
          v-if="available.length > 0"
          type="button"
          class="link"
          data-test="switch-existing"
          @click="flow.setNew(false)"
        >
          {{ $t('stations.dialog.chooseExisting') }}
        </button>
      </template>

      <label for="station-required">{{ $t('stations.dialog.required') }}</label>
      <input
        id="station-required"
        v-model="values.required"
        type="number"
        min="1"
        max="1000"
        step="1"
        inputmode="numeric"
        required
        data-test="required"
      >
      <p
        v-if="flow.shownErrors.value.required"
        class="error"
        data-test="required-error"
      >
        {{ $t(`stations.error.${flow.shownErrors.value.required}`) }}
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
          {{ $t('stations.dialog.save') }}
        </button>
        <button
          type="button"
          class="button secondary"
          data-test="cancel"
          @click="finish('cancelled')"
        >
          {{ $t('stations.dialog.cancel') }}
        </button>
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
}

input[type='text'],
input[type='number'],
select,
textarea {
  min-height: var(--tap-target);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.link {
  align-self: flex-start;
  min-height: var(--tap-target);
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-primary);
  text-decoration: underline;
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

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
