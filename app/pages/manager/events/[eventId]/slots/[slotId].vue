<script setup lang="ts">
import ShiftView from '~/components/ShiftView.vue'
import { errorMessageKey } from '~/utils/error-message-key'

const route = useRoute()
const eventApi = useEventApi()
const slotApi = useSlotApi()
const stationApi = useStationApi()
const eventId = String(route.params.eventId)
const slotId = String(route.params.slotId)
const key = `${eventId}-${slotId}`

const { data: event, error: eventError } = await useAsyncData(`shift-event-${key}`, () => eventApi.get(eventId))
const { data: shifts, error: shiftsError, refresh: refreshShifts } = await useAsyncData(`shift-slots-${eventId}`, () => slotApi.list(eventId))
const { data: stations, error: stationsError, refresh: refreshStations } = await useAsyncData(`shift-stations-${key}`, () => slotApi.listStations(eventId, slotId))
const { data: eventStations, error: eventStationsError, refresh: refreshEventStations } = await useAsyncData(`shift-event-stations-${eventId}`, () => stationApi.list(eventId))

const shift = computed(() => shifts.value?.find(s => s.id === slotId) ?? null)
const failed = computed(() => eventError.value ?? shiftsError.value ?? stationsError.value ?? eventStationsError.value)
const errorKey = computed(() => errorMessageKey((failed.value?.data as { code?: string } | undefined)?.code ?? (shifts.value && !shift.value ? 'not_found' : undefined)))

async function refresh() {
  await Promise.all([refreshShifts(), refreshStations(), refreshEventStations()])
}

function onDeleted() {
  return navigateTo(`/manager/events/${encodeURIComponent(eventId)}/days`)
}
</script>

<template>
  <main class="page">
    <NuxtLink
      class="back"
      :to="`/manager/events/${encodeURIComponent(eventId)}/days`"
    >
      {{ $t('shiftView.back') }}
    </NuxtLink>
    <p
      v-if="failed || !event || !shifts || !shift || !stations || !eventStations"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorKey) }}
    </p>
    <ShiftView
      v-else
      :event="event"
      :shift="shift"
      :shifts="shifts"
      :stations="stations"
      :event-stations="eventStations"
      @refresh="refresh"
      @deleted="onDeleted"
    />
  </main>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding: var(--spacing-md) 0;
}

.error {
  color: var(--color-danger);
}
</style>
