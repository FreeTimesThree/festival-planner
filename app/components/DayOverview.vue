<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Locale } from '#shared/domain'
import StationColumns from '~/components/StationColumns.vue'
import type { EventDto, ShiftDto, StationDto } from '~/composables/api-types'
import { dayAfter, dayBefore } from '~/utils/calendar-days'
import { dayNavigation } from '~/utils/day-navigation'
import { buildDays, dayHeading, defaultDayIndex, phaseLabelKey } from '~/utils/day-overview'

// Shows one day at a time with previous/next buttons; at the first and last day the edge button adds a day before/after
// ("+ Aufbau" / "+ Abbau"). The hosting page owns data and dialog and reacts to `add` and `edit`.
const props = defineProps<{ event: EventDto, shifts: ShiftDto[], stations: StationDto[] }>()
const emit = defineEmits<{ add: [day: string, stationId?: string], edit: [shiftId: string] }>()

const { locale } = useI18n()
const days = computed(() => buildDays(props.event, props.shifts))
const selected = ref(defaultDayIndex(days.value, new Date(), props.event.timezone))
// Days can vanish when the data is reloaded
const index = computed(() => Math.min(selected.value, days.value.length - 1))
const day = computed(() => days.value[index.value]!)
const navigation = computed(() => dayNavigation(days.value, index.value))
const heading = (date: string) => dayHeading(date, props.event.timezone, locale.value as Locale)
</script>

<template>
  <section class="day-overview">
    <div class="day-bar">
      <button
        v-if="navigation.previous !== null"
        type="button"
        class="nav"
        data-test="previous"
        :aria-label="$t('days.previous')"
        @click="selected = navigation.previous!"
      >
        {{ `‹ ${heading(days[navigation.previous]!.date)}` }}
      </button>
      <button
        v-else
        type="button"
        class="nav edge-add"
        data-test="add-setup"
        @click="emit('add', dayBefore(days[0]!.date))"
      >
        {{ $t('days.addSetup') }}
      </button>
      <header class="day-header">
        <h2 class="h4">
          {{ heading(day.date) }}
        </h2>
        <span
          v-if="phaseLabelKey(day.phase)"
          class="label"
          data-test="day-label"
        >{{ $t(`days.phase.${phaseLabelKey(day.phase)}`) }}</span>
      </header>
      <button
        v-if="navigation.next !== null"
        type="button"
        class="nav"
        data-test="next"
        :aria-label="$t('days.next')"
        @click="selected = navigation.next!"
      >
        {{ `${heading(days[navigation.next]!.date)} ›` }}
      </button>
      <button
        v-else
        type="button"
        class="nav edge-add"
        data-test="add-teardown"
        @click="emit('add', dayAfter(days[days.length - 1]!.date))"
      >
        {{ $t('days.addTeardown') }}
      </button>
    </div>
    <StationColumns
      :key="day.date"
      :event="event"
      :day="day"
      :stations="stations"
      @add="(date, stationId) => emit('add', date, stationId)"
      @edit="emit('edit', $event)"
    />
  </section>
</template>

<style scoped>
.day-overview {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.day-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.day-header {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-sm);
  order: -1;
  flex-basis: 100%;
}

.day-header h2 {
  margin: 0;
}

.label {
  padding: 0 var(--spacing-sm);
  border-radius: var(--radius);
  background: var(--color-accent-soft);
  font-size: var(--text-xs);
}

.nav {
  min-height: var(--tap-target);
  min-width: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.edge-add {
  border-style: dashed;
  color: var(--color-primary-strong);
  background: transparent;
}

@media (min-width: 64rem) {
  .day-header {
    order: 0;
    flex-basis: auto;
  }
}
</style>
