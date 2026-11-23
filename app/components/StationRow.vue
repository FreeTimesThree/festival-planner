<script setup lang="ts">
import type { SlotStationDto } from '~/composables/api-types'
import { createRequiredEditor } from '~/utils/station-form'

// One station of a shift: the number is edited inline and saved on confirm; the station can leave the shift.
// State and decisions live in `createRequiredEditor` (`~/utils/station-form`). The host refreshes on `changed`.
const props = defineProps<{ eventId: string, slotId: string, station: SlotStationDto }>()
const emit = defineEmits<{ changed: [] }>()

const editor = createRequiredEditor({
  eventId: props.eventId,
  slotId: props.slotId,
  stationId: props.station.id,
  required: props.station.required ?? 1,
  api: useSlotApi(),
})

async function save() {
  if (await editor.save()) emit('changed')
}

async function remove() {
  if (await editor.remove()) emit('changed')
}
</script>

<template>
  <li
    class="row"
    data-test="station-row"
  >
    <div class="info">
      <span
        class="name"
        data-test="station-name"
      >{{ station.name }}</span>
      <span
        v-if="station.location"
        class="text-muted text-sm"
      >{{ station.location }}</span>
    </div>
    <form
      class="edit"
      autocomplete="off"
      @submit.prevent="save"
    >
      <label :for="`required-${station.id}`">{{ $t('stations.required') }}</label>
      <input
        :id="`required-${station.id}`"
        v-model="editor.text.value"
        type="number"
        min="1"
        max="1000"
        step="1"
        inputmode="numeric"
        data-test="required"
      >
      <button
        type="submit"
        class="button"
        data-test="save-required"
        :disabled="!editor.canSave.value"
      >
        {{ $t('stations.saveRequired') }}
      </button>
      <button
        type="button"
        class="button secondary"
        data-test="remove-station"
        :disabled="editor.busy.value"
        @click="remove"
      >
        {{ $t('stations.remove') }}
      </button>
    </form>
    <p
      v-if="editor.invalidKey.value"
      class="error"
      data-test="required-error"
    >
      {{ $t(`stations.error.${editor.invalidKey.value}`) }}
    </p>
    <p
      v-if="editor.errorKey.value"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(editor.errorKey.value) }}
    </p>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
}

.info {
  display: flex;
  flex-direction: column;
}

.name {
  font-weight: 600;
}

.edit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
}

input[type='number'] {
  width: 5rem;
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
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

@media (min-width: 40rem) {
  .row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}
</style>
