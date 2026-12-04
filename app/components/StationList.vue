<script setup lang="ts">
import { ref } from 'vue';
import StationFormDialog from '~/components/StationFormDialog.vue';
import type { StationDto } from '~/composables/api-types';
import { createStationRemoval } from '~/utils/station-form';

// All stations of the event. The page loads them and refreshes on `refresh`.
// State and decisions live in `createStationRemoval` and `createStationDetailsForm`.
const props = defineProps<{ eventId: string, stations: StationDto[] }>();
const emit = defineEmits<{ refresh: [] }>();

const removal = createStationRemoval({ eventId: props.eventId, api: useStationApi() });
/** The open form: `station` null creates a station, a station edits it. Null while no form is open. */
const form = ref<{ station: StationDto | null } | null>(null);

function onSaved() {
  form.value = null;
  emit('refresh');
}

async function onRemove(stationId: string) {
  if (await removal.remove(stationId)) {
    emit('refresh');
  }
}
</script>

<template>
  <section class="list">
    <p
      v-if="removal.errorKey.value"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(removal.errorKey.value) }}
    </p>
    <ul
      v-if="stations.length > 0"
      class="rows"
    >
      <li
        v-for="s in stations"
        :key="s.id"
        class="row"
        data-test="station-row"
      >
        <div class="info">
          <span
            class="name"
            data-test="station-name"
          >{{ s.name }}</span>
          <span
            v-if="s.location"
            class="text-muted text-sm"
            data-test="station-location"
          >{{ s.location }}</span>
          <span
            v-if="s.description"
            class="text-sm"
            data-test="station-description"
          >{{ s.description }}</span>
        </div>
        <div
          v-if="removal.confirmingId.value !== s.id"
          class="row-actions"
        >
          <button
            type="button"
            class="button secondary"
            data-test="edit-station"
            @click="form = { station: s }"
          >
            <svg
              class="icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            ><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
            <span class="sr-only">{{ $t('stations.editNamed', { name: s.name }) }}</span>
          </button>
          <button
            type="button"
            class="button danger"
            data-test="delete-station"
            @click="removal.ask(s.id)"
          >
            <svg
              class="icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            ><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" /></svg>
            <span class="sr-only">{{ $t('stations.deleteNamed', { name: s.name }) }}</span>
          </button>
        </div>
        <div
          v-else
          class="actions"
        >
          <span class="text-sm">{{ $t('stations.deleteQuestion') }}</span>
          <button
            type="button"
            class="button danger"
            data-test="delete-station-confirm"
            :disabled="removal.busy.value"
            @click="onRemove(s.id)"
          >
            {{ $t('stations.deleteConfirm') }}
          </button>
          <button
            type="button"
            class="button secondary"
            data-test="delete-station-cancel"
            @click="removal.ask(null)"
          >
            {{ $t('stations.dialog.cancel') }}
          </button>
        </div>
      </li>
    </ul>
    <p
      v-else
      class="text-muted"
      data-test="no-stations"
    >
      {{ $t('stations.emptyEvent') }}
    </p>
    <div class="actions">
      <button
        type="button"
        class="button"
        data-test="create-station"
        @click="form = { station: null }"
      >
        {{ $t('stations.create') }}
      </button>
    </div>

    <StationFormDialog
      v-if="form"
      :event-id="eventId"
      :station="form.station"
      @saved="onSaved"
      @cancelled="form = null"
    />
  </section>
</template>

<style scoped>
.list {
  max-width: 1024px;
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: 0;
  margin: 0;
  list-style: none;
}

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

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-md);
}

.icon {
  display: block;
  width: 1.25rem;
  height: 1.25rem;
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.row-actions {
  display: flex;
  flex-wrap: nowrap;
  gap: var(--spacing-sm);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.row-actions .button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--tap-target);
  padding: 0;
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

@media (min-width: 40rem) {
  .row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}
</style>
