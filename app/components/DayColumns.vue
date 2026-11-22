<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Locale } from '#shared/domain'
import type { SlotDay } from '~/utils/group-slots-by-day'
import { dayAfter, dayBefore } from '~/utils/calendar-days'
import { dayNavigation } from '~/utils/day-navigation'
import { dayHeading, indexFromScroll, phaseLabelKey, shiftTimes, type ShiftItem } from '~/utils/day-overview'

// Presentation of the day overview. Desktop (64rem): all days as columns, "+ Aufbau"/"+ Abbau" at the edges.
// Phone: one day per track width (CSS scroll-snap), 44 px edge buttons to the neighbouring days. Decisions come from
// `dayNavigation`, `dayBefore` and `dayAfter`; the hosting page owns data and the dialog.
const props = defineProps<{
  event: { id: string, timezone: string }
  days: SlotDay<ShiftItem>[]
  /** The day shown on the phone. */
  selectedIndex: number
}>()
const emit = defineEmits<{ add: [day: string], select: [index: number] }>()

const { locale } = useI18n()
const heading = (date: string) => dayHeading(date, props.event.timezone, locale.value as Locale)
const shiftLink = (slotId: string) => `/manager/events/${encodeURIComponent(props.event.id)}/slots/${encodeURIComponent(slotId)}`

const track = ref<HTMLElement | null>(null)

onMounted(() => scrollToDay(props.selectedIndex, false))

function scrollToDay(index: number, smooth: boolean) {
  const el = track.value
  if (!el) return
  el.scrollTo({ left: index * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
}

// A plain scroll handler keeps the selected day in sync (scrollend is not available in all Safari versions);
// it only does a division and emits when the index changes.
function onScroll() {
  const el = track.value
  if (!el) return
  const index = indexFromScroll(el.scrollLeft, el.clientWidth, props.days.length)
  if (index !== props.selectedIndex) emit('select', index)
}

function navigation() {
  return dayNavigation(props.days, props.selectedIndex)
}
</script>

<template>
  <div class="overview">
    <button
      v-if="navigation().previous !== null"
      type="button"
      class="edge edge-nav edge-previous"
      data-test="previous"
      :aria-label="$t('days.previous')"
      @click="scrollToDay(navigation().previous!, true)"
    >
      <span class="edge-name">{{ heading(days[navigation().previous!]!.date) }}</span>
    </button>
    <button
      type="button"
      class="edge edge-add edge-setup"
      data-test="add-setup"
      @click="emit('add', dayBefore(days[0]!.date))"
    >
      {{ $t('days.addSetup') }}
    </button>

    <div
      ref="track"
      class="track"
      data-test="track"
      @scroll.passive="onScroll"
    >
      <section
        v-for="day in days"
        :key="day.date"
        class="day"
        data-test="day"
        :data-date="day.date"
        :aria-label="heading(day.date)"
      >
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
          type="button"
          class="add"
          data-test="add-shift"
          @click="emit('add', day.date)"
        >
          {{ $t('days.addShift') }}
        </button>
        <ul class="shifts">
          <li
            v-for="shift in day.slots"
            :key="shift.id"
          >
            <NuxtLink
              :to="shiftLink(shift.id)"
              class="shift"
              data-test="shift"
            >
              <span class="shift-name">{{ shift.name }}</span>
              <span class="text-sm text-muted">{{ shiftTimes(shift.source, event.timezone) }}</span>
              <span
                v-if="phaseLabelKey(shift.phase)"
                class="label"
                data-test="shift-label"
              >{{ $t(`days.phase.${phaseLabelKey(shift.phase)}`) }}</span>
            </NuxtLink>
          </li>
        </ul>
        <button
          v-if="day.slots.length > 0"
          type="button"
          class="add"
          data-test="add-shift-bottom"
          @click="emit('add', day.date)"
        >
          {{ $t('days.addShift') }}
        </button>
      </section>
    </div>

    <button
      type="button"
      class="edge edge-add edge-teardown"
      data-test="add-teardown"
      @click="emit('add', dayAfter(days[days.length - 1]!.date))"
    >
      {{ $t('days.addTeardown') }}
    </button>
    <button
      v-if="navigation().next !== null"
      type="button"
      class="edge edge-nav edge-next"
      data-test="next"
      :aria-label="$t('days.next')"
      @click="scrollToDay(navigation().next!, true)"
    >
      <span class="edge-name">{{ heading(days[navigation().next!]!.date) }}</span>
    </button>
  </div>
</template>

<style scoped>
/* Phone: [previous 44px] [track] [next 44px]; the edge buttons are full height. */
.overview {
  display: grid;
  grid-template-columns: var(--tap-target) minmax(0, 1fr) var(--tap-target);
  align-items: stretch;
  min-height: 60dvh;
}

.track {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.track::-webkit-scrollbar {
  display: none;
}

.day {
  flex: 0 0 100%;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: 0 var(--spacing-sm);
  box-sizing: border-box;
}

.edge {
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.edge-nav {
  grid-row: 1;
  width: var(--tap-target);
  padding: 0;
  border-width: 0 1px;
}

.edge-previous {
  grid-column: 1;
}

.edge-next {
  grid-column: 3;
}

.edge-name {
  display: block;
  writing-mode: vertical-rl;
  padding: var(--spacing-md) 0;
  font-size: var(--text-sm);
  color: var(--color-text-muted);
  white-space: nowrap;
}

.edge-add {
  display: none;
}

.day-header {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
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

.add {
  min-height: var(--tap-target);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--color-primary-strong);
  cursor: pointer;
}

.shifts {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  margin: 0;
  padding: 0;
  list-style: none;
}

.shift {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-xs);
  min-height: var(--tap-target);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
}

.shift-name {
  font-weight: 600;
}

/* Desktop: all days side by side, dashed tall edge buttons for setup and teardown. */
@media (min-width: 64rem) {
  .overview {
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--spacing-md);
  }

  .track {
    gap: var(--spacing-md);
    scroll-snap-type: none;
    overflow-x: auto;
  }

  .day {
    flex: 1 1 14rem;
    min-width: 14rem;
    scroll-snap-align: none;
    padding: 0;
  }

  .edge-nav {
    display: none;
  }

  .edge-add {
    display: block;
    grid-row: 1;
    padding: 0 var(--spacing-md);
    border: 2px dashed var(--color-border);
    border-radius: var(--radius);
    background: transparent;
    color: var(--color-primary-strong);
    writing-mode: vertical-rl;
  }

  .edge-setup {
    grid-column: 1;
  }

  .edge-teardown {
    grid-column: 3;
  }
}
</style>
