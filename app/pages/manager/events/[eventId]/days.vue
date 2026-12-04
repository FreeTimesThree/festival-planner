<script setup lang="ts">
import { ref } from 'vue';
import DayOverview from '~/components/DayOverview.vue';
import ShiftDialog from '~/components/ShiftDialog.vue';
import { errorMessageKey } from '~/utils/error-message-key';

const route = useRoute();
const eventApi = useEventApi();
const shiftApi = useShiftApi();
const stationApi = useStationApi();
const eventId = String(route.params.eventId);
const { data: event, error } = await useAsyncData(`days-event-${eventId}`, () => eventApi.get(eventId));
const { data: shifts, error: shiftsError, refresh: refreshShifts } = await useAsyncData(`days-shifts-${eventId}`, () => shiftApi.list(eventId));
const { data: stations, error: stationsError, refresh: refreshStations } = await useAsyncData(`days-stations-${eventId}`, () => stationApi.list(eventId));
const failed = computed(() => error.value ?? shiftsError.value ?? stationsError.value);

/** The open dialog: a new shift on `day` (optionally for one station) or the shift to edit. Null while closed. */
const dialog = ref<{ day: string, stationId?: string, startTime?: string, shift?: NonNullable<typeof shifts.value>[number] } | null>(null);

function onAdd(day: string, stationId?: string, startTime?: string) {
  dialog.value = { day, stationId, startTime };
}

function onEdit(shiftId: string) {
  const shift = shifts.value?.find(s => s.id === shiftId);
  if (shift && event.value) {
    dialog.value = { day: shift.startsAt.slice(0, 10), shift };
  }
}

async function onSaved() {
  dialog.value = null;
  await Promise.all([refreshShifts(), refreshStations()]);
}
</script>

<template>
  <main class="wide">
    <h1 class="h2">
      {{ $t('nav.daysAndShifts') }}
    </h1>
    <p
      v-if="failed || !event || !shifts || !stations"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((failed?.data as { code?: string } | undefined)?.code)) }}
    </p>
    <p
      v-else-if="stations.length === 0"
      data-test="no-stations"
    >
      {{ $t('days.noStations') }}
      <NuxtLink
        :to="`/manager/events/${encodeURIComponent(eventId)}/stations`"
        data-test="stations-link"
      >
        {{ $t('days.toStations') }}
      </NuxtLink>
    </p>
    <template v-else>
      <DayOverview
        :event="event"
        :shifts="shifts"
        :stations="stations"
        @add="onAdd"
        @edit="onEdit"
      />
      <ShiftDialog
        v-if="dialog"
        :event="event"
        :day="dialog.day"
        :station-id="dialog.stationId"
        :start-time="dialog.startTime"
        :shift="dialog.shift"
        :stations="stations"
        @saved="onSaved"
        @cancelled="dialog = null"
      />
    </template>
  </main>
</template>

<style scoped>
.wide {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding-block: var(--spacing-md);
  padding-inline: max(1%, 0.5rem);
}

.error {
  color: var(--color-danger);
}
</style>
