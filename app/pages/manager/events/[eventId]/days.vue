<script setup lang="ts">
import DayOverview from '~/components/DayOverview.vue'
import { errorMessageKey } from '~/utils/error-message-key'

const route = useRoute()
const eventApi = useEventApi()
const slotApi = useSlotApi()
const eventId = String(route.params.eventId)
const { data: event, error } = await useAsyncData(`days-event-${eventId}`, () => eventApi.get(eventId))
const { data: shifts, error: shiftsError, refresh } = await useAsyncData(`days-slots-${eventId}`, () => slotApi.list(eventId))
const failed = computed(() => error.value ?? shiftsError.value)
</script>

<template>
  <main class="wide">
    <h1 class="h2">
      {{ $t('nav.daysAndSlots') }}
    </h1>
    <p
      v-if="failed || !event || !shifts"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((failed?.data as { code?: string } | undefined)?.code)) }}
    </p>
    <DayOverview
      v-else
      :event="event"
      :shifts="shifts"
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
