<script setup lang="ts">
import type { StationDetailsErrors } from '~/utils/station-form';

// Name, place and description of a station. Used by the station form.
// The hosting form owns the values (`v-model:name` and so on) and the checks (`station-form.ts`).
defineProps<{ errors: StationDetailsErrors }>();
const name = defineModel<string>('name', { required: true });
const location = defineModel<string>('location', { required: true });
const description = defineModel<string>('description', { required: true });
</script>

<template>
  <label for="station-name">{{ $t('stations.dialog.name') }}</label>
  <input
    id="station-name"
    v-model="name"
    type="text"
    maxlength="100"
    data-test="name"
  >
  <p
    v-if="errors.name"
    class="error"
    data-test="name-error"
  >
    {{ $t(`stations.error.${errors.name}`) }}
  </p>
  <label for="station-location">{{ $t('stations.dialog.location') }}</label>
  <input
    id="station-location"
    v-model="location"
    type="text"
    maxlength="200"
    data-test="location"
  >
  <p
    v-if="errors.location"
    class="error"
    data-test="location-error"
  >
    {{ $t(`stations.error.${errors.location}`) }}
  </p>
  <label for="station-description">{{ $t('stations.dialog.description') }}</label>
  <textarea
    id="station-description"
    v-model="description"
    rows="3"
    maxlength="2000"
    data-test="description"
    aria-describedby="station-description-hint"
  />
  <p
    id="station-description-hint"
    class="text-muted text-sm"
    data-test="description-hint"
  >
    {{ $t('stations.dialog.descriptionHint') }}
  </p>
  <p
    v-if="errors.description"
    class="error"
    data-test="description-error"
  >
    {{ $t(`stations.error.${errors.description}`) }}
  </p>
</template>

<style scoped>
input[type='text'],
textarea {
  min-height: var(--tap-target);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.error {
  color: var(--color-danger);
}
</style>
