<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { DayStripEntry } from '~/utils/day-overview';

// Horizontally scrolling strip of day pills; the hosting component owns the selection.
const props = defineProps<{ entries: DayStripEntry[], selected: number }>();
const emit = defineEmits<{ select: [index: number] }>();

const stripEl = ref<HTMLElement | null>(null);
// Keep the selected entry visible in the horizontally scrolling strip
watch(() => props.selected, async () => {
  await nextTick();
  stripEl.value?.querySelector('[aria-current="date"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
}, { flush: 'post' });
</script>

<template>
  <ol
    ref="stripEl"
    class="strip"
    data-test="strip"
    :aria-label="$t('days.strip')"
  >
    <li
      v-for="(entry, i) in entries"
      :key="entry.date"
    >
      <button
        type="button"
        class="strip-day"
        :class="{ current: i === selected }"
        data-test="strip-day"
        :aria-current="i === selected ? 'date' : undefined"
        @click="emit('select', i)"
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
</template>

<style scoped>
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

/* Scoped styles do not cross component boundaries, so the label look is repeated here. */
.label {
  padding: 0 var(--spacing-sm);
  border-radius: var(--radius);
  background: var(--color-accent-soft);
  font-size: var(--text-xs);
}

.strip-day.current .label {
  color: var(--color-text);
}
</style>
