<script setup lang="ts">
import EventOverview from '~/components/EventOverview.vue';
import { errorMessageKey } from '~/utils/error-message-key';

const route = useRoute();
const eventApi = useEventApi();
const eventId = String(route.params.eventId);
const stationApi = useStationApi();
const { data: event, error } = await useAsyncData(`event-overview-${eventId}`, () => eventApi.get(eventId));
const { data: stations } = await useAsyncData(`event-overview-stations-${eventId}`, () => stationApi.list(eventId));
</script>

<template>
  <main class="page">
    <p
      v-if="error || !event"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((error?.data as { code?: string } | undefined)?.code)) }}
    </p>
    <EventOverview
      v-else
      :event="event"
      :has-stations="(stations?.length ?? 0) > 0"
    />
  </main>
</template>

<style scoped>
.error {
  color: var(--color-danger);
}
</style>
