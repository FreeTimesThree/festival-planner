<script setup lang="ts">
import StationList from '~/components/StationList.vue'
import { errorMessageKey } from '~/utils/error-message-key'
import { listedStations } from '~/utils/station-form'

const route = useRoute()
const stationApi = useStationApi()
const eventId = String(route.params.eventId)
const { data: stations, error, refresh } = await useAsyncData(`stations-${eventId}`, () => stationApi.list(eventId))
const listed = computed(() => listedStations(stations.value ?? []))
</script>

<template>
  <main class="wide">
    <h1 class="h2">
      {{ $t('stations.title') }}
    </h1>
    <p
      v-if="error || !stations"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((error?.data as { code?: string } | undefined)?.code)) }}
    </p>
    <StationList
      v-else
      :event-id="eventId"
      :stations="listed"
      @refresh="refresh()"
    />
  </main>
</template>

<style scoped>
.wide {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding: var(--spacing-md) 0;
}

.error {
  color: var(--color-danger);
}
</style>
