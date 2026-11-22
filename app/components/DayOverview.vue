<script setup lang="ts">
import { computed, ref } from 'vue'
import DayColumns from '~/components/DayColumns.vue'
import ShiftDialog from '~/components/ShiftDialog.vue'
import type { EventDto, SlotDto } from '~/composables/api-types'
import { dayAfter, dayBefore } from '~/utils/calendar-days'
import { buildDays, defaultDayIndex } from '~/utils/day-overview'

// Hosts the day columns and the shift dialog; the page loads the data and refreshes it on `refresh`.
const props = defineProps<{ event: EventDto, shifts: SlotDto[] }>()
const emit = defineEmits<{ refresh: [] }>()

const days = computed(() => buildDays(props.event, props.shifts))
const selected = ref(defaultDayIndex(days.value, new Date(), props.event.timezone))
const dialogDay = ref<string | null>(null)

function onSaved() {
  dialogDay.value = null
  emit('refresh')
}
</script>

<template>
  <section class="day-overview">
    <div class="actions">
      <button
        type="button"
        class="button secondary"
        data-test="header-add-setup"
        @click="dialogDay = dayBefore(days[0]!.date)"
      >
        {{ $t('days.addSetup') }}
      </button>
      <button
        type="button"
        class="button secondary"
        data-test="header-add-teardown"
        @click="dialogDay = dayAfter(days[days.length - 1]!.date)"
      >
        {{ $t('days.addTeardown') }}
      </button>
    </div>
    <DayColumns
      :event="event"
      :days="days"
      :selected-index="selected"
      @add="dialogDay = $event"
      @select="selected = $event"
    />
    <ShiftDialog
      v-if="dialogDay"
      :key="dialogDay"
      :event="event"
      :day="dialogDay"
      :shifts="shifts"
      @saved="onSaved"
      @cancelled="dialogDay = null"
    />
  </section>
</template>

<style scoped>
.day-overview {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border-radius: var(--radius);
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
}

/* The desktop has the edge buttons next to the columns. */
@media (min-width: 64rem) {
  .actions {
    display: none;
  }
}
</style>
