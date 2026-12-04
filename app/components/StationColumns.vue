<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { StationDto } from '~/composables/api-types';
import { fillPercent, fillStatus, layoutStationColumns, phaseLabelKey, proposedStartTime, shiftEndDateHint, shiftTimes, stationNav, stationScrollTarget, type ShiftItem, type StationNav } from '~/utils/day-overview';
import type { ShiftDay } from '~/utils/group-shifts-by-day';

// One day: a column per station with a shift that day, time runs down in one shared quarter-hour grid (equal times share a row).
// Phone: one station column per track width (CSS scroll-snap); desktop (64rem): columns side by side. The page owns data and dialog.
const props = defineProps<{
  event: { id: string, timezone: string }
  day: ShiftDay<ShiftItem>
  stations: StationDto[]
}>();
const emit = defineEmits<{ add: [day: string, stationId?: string, startTime?: string], edit: [shiftId: string] }>();

/** "Add shift" of a station: proposes the end of its latest shift of the day as start time. */
const addTo = (stationId: string) => emit('add', props.day.date, stationId, proposedStartTime(props.day.shifts, stationId, props.day.date, props.event.timezone) ?? undefined);

const layout = computed(() => layoutStationColumns(props.day.shifts, props.stations, props.event.timezone));
// Grid lines: row 1 is the header, then the quarter-hour rows, then the footer. Inside a column's list (a subgrid over the
// quarter-hour rows) the lines start at 1, so a shift at row index i starts at line i + 1.
const footerRow = computed(() => layout.value.rows.total + 2);
const rowTemplate = computed(() => `auto repeat(${layout.value.rows.total}, auto) auto`);

// Previous/next station buttons for narrow layouts where the columns do not all fit
const trackEl = ref<HTMLElement | null>(null);
const nav = ref<StationNav>({ visible: false, canPrevious: false, canNext: false });
const updateNav = () => {
  const el = trackEl.value;
  if (el) {
    nav.value = stationNav(el.scrollLeft, el.clientWidth, el.scrollWidth, layout.value.columns.length);
  }
};
const go = (direction: -1 | 1) => {
  const el = trackEl.value;
  if (el) {
    el.scrollTo?.({ left: stationScrollTarget(direction, el.scrollLeft, el.clientWidth, el.scrollWidth, layout.value.columns.length), behavior: 'smooth' });
  }
};
let observer: ResizeObserver | undefined;
onMounted(() => {
  updateNav();
  if (typeof ResizeObserver !== 'undefined' && trackEl.value) {
    observer = new ResizeObserver(updateNav);
    observer.observe(trackEl.value);
  }
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div
    v-if="layout.columns.length === 0"
    class="empty"
    data-test="empty"
  >
    <p>{{ $t('days.emptyDay') }}</p>
    <button
      type="button"
      class="add"
      data-test="add-shift-empty"
      @click="emit('add', day.date)"
    >
      {{ $t('days.addShift') }}
    </button>
  </div>
  <div
    v-else
    class="area"
  >
    <button
      v-if="nav.visible"
      type="button"
      class="station-nav"
      data-test="station-previous"
      :disabled="!nav.canPrevious"
      @click="go(-1)"
    >
      <span class="station-nav-text">{{ $t('days.previousStation') }}</span>
    </button>
    <div
      ref="trackEl"
      class="track"
      data-test="track"
      :style="{ '--stations': layout.columns.length, 'gridTemplateRows': rowTemplate }"
      @scroll.passive="updateNav"
    >
      <section
        v-for="column in layout.columns"
        :key="column.station.id"
        class="station"
        data-test="station"
        :data-station="column.station.id"
        :aria-label="column.station.name"
        :style="{ gridTemplateColumns: `repeat(${column.lanes}, minmax(0, 1fr))` }"
      >
        <h3 class="station-name h4">
          {{ column.station.name }}
        </h3>
        <ul
          class="shifts"
          :style="{ gridRow: `2 / ${footerRow}` }"
        >
          <li
            v-for="{ shift, rowStart, rowEnd, lane, laneSpan } in column.items"
            :key="shift.id"
            class="shift-cell"
            data-test="shift-cell"
            :style="{ gridRow: `${rowStart + 1} / ${rowEnd + 1}`, gridColumn: `${lane + 1} / span ${laneSpan}` }"
          >
            <button
              type="button"
              class="shift"
              :class="`level-${fillStatus(shift.count, shift.capacity).level}`"
              data-test="shift"
              @click="emit('edit', shift.id)"
            >
              <span class="shift-time">
                {{ shiftTimes(shift.source, event.timezone) }}
                <span
                  v-if="shiftEndDateHint(shift.source, event.timezone)"
                  class="text-sm text-muted"
                  data-test="shift-end-date"
                >{{ $t('days.endsOn', { date: shiftEndDateHint(shift.source, event.timezone) }) }}</span>
              </span>
              <span
                class="bar"
                aria-hidden="true"
              ><span
                class="bar-fill"
                :style="{ width: `${fillPercent(shift.count, shift.capacity)}%` }"
              /></span>
              <span class="shift-foot">
                <span
                  class="people"
                  :class="shift.count >= shift.capacity ? 'reached' : 'missing'"
                  :title="$t('days.fillTitle', { count: shift.count, capacity: shift.capacity })"
                  :aria-label="$t('days.fillTitle', { count: shift.count, capacity: shift.capacity })"
                  data-test="fill"
                >
                  {{ $t('days.assigned') }}
                  <span
                    class="assigned"
                    data-test="fill-assigned"
                  >{{ shift.count }}</span>
                  {{ $t('days.required') }}
                  <span data-test="fill-required">{{ shift.capacity }}</span>
                </span>
                <span
                  v-if="phaseLabelKey(shift.phase)"
                  class="label"
                  data-test="shift-label"
                >{{ $t(`days.phase.${phaseLabelKey(shift.phase)}`) }}</span>
              </span>
            </button>
          </li>
        </ul>
        <button
          type="button"
          class="add station-add"
          data-test="add-shift"
          :style="{ gridRow: footerRow }"
          @click="addTo(column.station.id)"
        >
          {{ $t('days.addShift') }}
        </button>
      </section>
    </div>
    <button
      v-if="nav.visible"
      type="button"
      class="station-nav"
      data-test="station-next"
      :disabled="!nav.canNext"
      @click="go(1)"
    >
      <span class="station-nav-text">{{ $t('days.nextStation') }}</span>
    </button>
  </div>
</template>

<style scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
}

.area {
  display: flex;
  align-items: stretch;
  gap: var(--spacing-xs);
}

.station-nav {
  flex: none;
  padding: var(--spacing-xs) 0.125rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--text-sm);
  cursor: pointer;
  writing-mode: vertical-rl;
}

.station-nav:disabled {
  opacity: 0.4;
  cursor: default;
}

.station-nav-text {
  position: sticky;
  top: var(--spacing-md);
}

.track {
  flex: 1;
  min-width: 0;
  /* One grid for all stations: header row, quarter-hour rows (empty ones collapse), footer row (rows set inline). */
  display: grid;
  grid-template-columns: repeat(var(--stations), 100%);
  align-content: start;
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.track::-webkit-scrollbar {
  display: none;
}

/* Each station is a subgrid over the shared rows; its columns are its lanes. */
.station {
  grid-row: 1 / -1;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  display: grid;
  grid-template-rows: subgrid;
  column-gap: var(--spacing-sm);
  padding: 0 var(--spacing-sm);
  box-sizing: border-box;
}

.station-name {
  grid-row: 1;
  grid-column: 1 / -1;
  position: sticky;
  top: 0;
  z-index: 1;
  margin: 0;
  padding-bottom: var(--spacing-sm);
  background: var(--color-bg);
}

.station-add {
  grid-column: 1 / -1;
  margin-top: var(--spacing-sm);
}

.add {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--color-primary-strong);
  cursor: pointer;
}

.shifts {
  grid-column: 1 / -1;
  display: grid;
  grid-template-rows: subgrid;
  grid-template-columns: subgrid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.shift-cell {
  display: flex;
  min-width: 0;
  margin-block: calc(var(--spacing-xs) / 2);
}

.shift {
  flex: 1;
  min-width: 0;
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
  font: inherit;
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}

.shift-time {
  font-weight: 600;
}

.shift-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--spacing-xs) var(--spacing-sm);
  width: 100%;
}

.people {
  font-size: var(--text-sm);
}

/* The numbers carry the information; colour is only extra */
.people .assigned {
  font-weight: 600;
}

.people.missing .assigned {
  color: var(--color-danger);
}

.people.reached .assigned {
  color: var(--color-primary-strong);
}

.bar {
  display: block;
  width: 100%;
  height: 0.25rem;
  border-radius: var(--radius);
  background: var(--color-border-soft);
  overflow: hidden;
}

.bar-fill {
  display: block;
  height: 100%;
  background: var(--color-primary);
}

.level-almost .bar-fill {
  background: var(--color-accent);
}

.level-full .bar-fill {
  background: var(--color-danger);
}

.label {
  margin-left: auto;
  padding: 0 var(--spacing-sm);
  border-radius: var(--radius);
  background: var(--color-accent-soft);
  font-size: var(--text-xs);
}

@media (min-width: 64rem) {
  .track {
    grid-template-columns: repeat(var(--stations), minmax(14rem, 1fr));
    column-gap: var(--spacing-md);
    scroll-snap-type: none;
  }

  .station {
    scroll-snap-align: none;
    padding: 0;
  }
}
</style>
