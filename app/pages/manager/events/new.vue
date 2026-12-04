<script setup lang="ts">
import EventForm from '~/components/EventForm.vue';
import { createEventForm } from '~/utils/event-form';

const flow = createEventForm(useEventApi());
const { values, busy, errorKey, canSave, shownErrors } = flow;

async function onSubmit() {
  const id = await flow.save();
  if (id) {
    await navigateTo(`/manager/events/${encodeURIComponent(id)}`);
  }
}
</script>

<template>
  <main class="page">
    <h1 class="h2">
      {{ $t('events.new.title') }}
    </h1>
    <EventForm
      :values="values"
      :shown-errors="shownErrors"
      :error-key="errorKey"
      :can-save="canSave"
      :busy="busy"
      :submit-label="$t('events.new.save')"
      @submit="onSubmit"
      @toggle-locale="flow.toggleLocale"
    />
  </main>
</template>
