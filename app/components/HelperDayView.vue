<script setup lang="ts">
import { computed } from 'vue';
import type { Locale } from '#shared/domain';
import DayStrip from '~/components/DayStrip.vue';
import HelperShiftCard from '~/components/HelperShiftCard.vue';
import type { HelperPlanDto } from '~/composables/api-types';
import { buildDays, dayHeading, dayStrip, phaseLabelKey } from '~/utils/day-overview';
import { helperDayView } from '~/utils/helper-day-view';

// Strip of the event days plus the stations and shift cards of the selected day. The page owns data, selection and actions.
const props = defineProps<{ plan: HelperPlanDto, selected: number, busy: boolean }>();
const emit = defineEmits<{ select: [index: number], signUp: [shiftId: string], signOut: [shiftId: string], switch: [fromShiftId: string, toShiftId: string] }>();

const { locale } = useI18n();
const days = computed(() => buildDays(props.plan.event, props.plan.shifts));
const index = computed(() => Math.min(props.selected, days.value.length - 1));
const day = computed(() => days.value[index.value]);
const stations = computed(() => (day.value ? helperDayView(props.plan, day.value.date, new Date()) : []));
</script>

<template>
  <section
    v-if="day"
    class="day-view"
  >
    <DayStrip
      :entries="dayStrip(days)"
      :selected="index"
      @select="emit('select', $event)"
    />
    <header class="day-header">
      <h2 class="h4">
        {{ dayHeading(day.date, plan.event.timezone, locale as Locale) }}
      </h2>
      <span
        v-if="phaseLabelKey(day.phase)"
        class="label"
        data-test="day-label"
      >{{ $t(`days.phase.${phaseLabelKey(day.phase)}`) }}</span>
    </header>
    <p
      v-if="stations.length === 0"
      data-test="no-shifts"
    >
      {{ $t('helper.noShifts') }}
    </p>
    <section
      v-for="station in stations"
      :key="station.id"
      class="station"
      data-test="station"
      :data-station="station.id"
    >
      <h3 class="h5">
        {{ station.name }}
      </h3>
      <p
        v-if="station.location"
        class="text-muted"
        data-test="station-location"
      >
        {{ station.location }}
      </p>
      <p
        v-if="station.description"
        data-test="station-description"
      >
        {{ station.description }}
      </p>
      <ul class="cards">
        <HelperShiftCard
          v-for="card in station.cards"
          :key="card.shift.id"
          :card="card"
          :busy="busy"
          @sign-up="emit('signUp', card.shift.id)"
          @sign-out="emit('signOut', card.shift.id)"
          @switch="card.switchFrom && emit('switch', card.switchFrom.shiftId, card.shift.id)"
        />
      </ul>
    </section>
  </section>
</template>

<style scoped>
.day-view {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.day-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
}

.label {
  padding: 0 var(--spacing-sm);
  border-radius: var(--radius);
  background: var(--color-accent-soft);
  font-size: var(--text-xs);
}

.station {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.cards {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
