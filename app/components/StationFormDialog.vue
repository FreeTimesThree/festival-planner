<script setup lang="ts">
import { onMounted, ref } from 'vue';
import StationFields from '~/components/StationFields.vue';
import type { StationDto } from '~/composables/api-types';
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control';
import { createStationDetailsForm } from '~/utils/station-form';

// Dialog to create a station or to edit its name, place and description (`station` null: create).
// The station list mounts it (`v-if`) and refreshes on `saved`. State and checks live in `createStationDetailsForm`.
const props = defineProps<{ eventId: string, station: StationDto | null }>();
const emit = defineEmits<{ saved: [station: StationDto], cancelled: [] }>();

const flow = createStationDetailsForm({ eventId: props.eventId, station: props.station, api: useStationApi() });
const { values } = flow;

const dialog = ref<HTMLDialogElement | null>(null);
let finished = false;

onMounted(() => openDialog(dialog.value));

function finish(event: 'saved' | 'cancelled', station: StationDto | null = null) {
  if (finished) {
    return;
  }
  finished = true;
  if (event === 'saved' && station) {
    emit('saved', station);
  }
  else {
    emit('cancelled');
  }
  closeDialog(dialog.value);
}

async function submit() {
  const saved = await flow.save();
  if (saved) {
    finish('saved', saved);
  }
}

function onBackdrop(e: MouseEvent) {
  if (isBackdropClick(e)) {
    finish('cancelled');
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    data-test="dialog"
    aria-labelledby="station-form-title"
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
        id="station-form-title"
        class="h3"
      >
        {{ station ? $t('stations.form.editTitle') : $t('stations.create') }}
      </h2>

      <StationFields
        v-model:name="values.name"
        v-model:location="values.location"
        v-model:description="values.description"
        :errors="flow.shownErrors.value"
      />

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
          {{ $t('stations.form.save') }}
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
