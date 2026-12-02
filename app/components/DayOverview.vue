<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { Locale } from '#shared/domain'
import StationColumns from '~/components/StationColumns.vue'
import type { EventDto, ShiftDto, StationDto } from '~/composables/api-types'
import { dayAfter, dayBefore } from '~/utils/calendar-days'
import { dayNavigation } from '~/utils/day-navigation'
import { buildDays, dayHeading, dayStrip, defaultDayIndex, phaseLabelKey } from '~/utils/day-overview'

// Shows one day at a time with previous/next buttons; at the first and last day the edge button adds a day before/after
// ("+ Aufbau" / "+ Abbau"). The hosting page owns data and dialog and reacts to `add` and `edit`.
const props = defineProps<{ event: EventDto, shifts: ShiftDto[], stations: StationDto[] }>()
const emit = defineEmits<{ add: [day: string, stationId?: string, startTime?: string], edit: [shiftId: string] }>()

const { locale } = useI18n()
const days = computed(() => buildDays(props.event, props.shifts))
const selected = ref(defaultDayIndex(days.value, new Date(), props.event.timezone))
// Days can vanish when the data is reloaded
const index = computed(() => Math.min(selected.value, days.value.length - 1))
const day = computed(() => days.value[index.value]!)
const navigation = computed(() => dayNavigation(days.value, index.value))
const strip = computed(() => dayStrip(days.value))
const stripEl = ref<HTMLElement | null>(null)
// Keep the selected entry visible in the horizontally scrolling strip
watch(index, async () => {
  await nextTick()
  stripEl.value?.querySelector('[aria-current="date"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
}, { flush: 'post' })
const heading = (date: string) => dayHeading(date, props.event.timezone, locale.value as Locale)
</script>

<template>
  <section class="day-overview">
    <ol
      ref="stripEl"
      class="strip"
      data-test="strip"
      :aria-label="$t('days.strip')"
    >
      <li
        v-for="(entry, i) in strip"
        :key="entry.date"
      >
        <button
          type="button"
          class="strip-day"
          :class="{ current: i === index }"
          data-test="strip-day"
          :aria-current="i === index ? 'date' : undefined"
          @click="selected = i"
        >
          <span class="strip-number">{{ $t('days.dayNumber', { n: entry.number }) }}</span>
          <span
            v-if="entry.phase"
            class="label"
            data-test="strip-label"
          >{{ $t(`days.phase.${entry.phase}`) }}</span>
        </button>
      </li>
    </ol>
    <div class="day-bar">
      <button
        v-if="navigation.previous !== null"
        type="button"
        class="nav"
        data-test="previous"
        :aria-label="$t('days.previousLabel', { date: heading(days[navigation.previous]!.date) })"
        @click="selected = navigation.previous!"
      >
        {{ $t('days.previous') }}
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
        :aria-label="$t('days.nextLabel', { date: heading(days[navigation.next]!.date) })"
        @click="selected = navigation.next!"
      >
        {{ $t('days.next') }}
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
      @add="(date, stationId, startTime) => emit('add', date, stationId, startTime)"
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

.strip {
  display: flex;
  gap: var(--spacing-sm);
  width: fit-content;
  max-width: 100%;
  margin: 0 auto;
  /* Side padding keeps the overlapping first and last pill from being clipped. */
  padding: 0 var(--spacing-md) var(--spacing-xs);
  list-style: none;
  overflow-x: auto;
  scroll-snap-type: x proximity;
}

.strip li {
  position: relative; /* makes z-index work */
  flex: none;
  scroll-snap-align: center;
}

/*
 * Pills overlap. The current day lies on top, then its neighbours stepwise
 * (two on each side); the rest keeps DOM order. Without the second step the
 * later pill would cover the one to the right of a neighbour.
 */
.strip li:has(.current) + li + li,
.strip li:has(+ li + li .current) {
  z-index: 2;
}

.strip li:has(.current) + li,
.strip li:has(+ li .current) {
  z-index: 3;
}

.strip li:has(.current) {
  z-index: 4;
}

.strip-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs);
  min-height: var(--tap-target);
  min-width: 4rem;
  margin: 0 -1rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--color-border);
  border-radius: 2em;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}

@media (prefers-reduced-motion: no-preference) {
  .strip-day {
    transition: margin 0.2s ease;
  }
}

.strip-day.current {
  margin: 0 1.25rem;
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.strip-number {
  font-weight: 600;
}

.strip-day.current .label {
  color: var(--color-text);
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
