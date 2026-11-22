<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatDate } from '#shared/time'
import type { Locale } from '#shared/domain'
import ShiftDialog from '~/components/ShiftDialog.vue'
import StationAddDialog from '~/components/StationAddDialog.vue'
import StationRow from '~/components/StationRow.vue'
import type { EventDto, SlotDto, SlotStationsDto, StationDto } from '~/composables/api-types'
import { phaseLabelKey, shiftTimes } from '~/utils/day-overview'
import { errorMessageKey } from '~/utils/error-message-key'
import { slotLocalTimes } from '~/utils/slot-form'
import { availableStations } from '~/utils/station-form'

// One shift with its stations. The page loads the data and refreshes it on `refresh`; `deleted` follows a removal.
const props = defineProps<{
  event: EventDto
  shift: SlotDto
  /** All shifts of the event (the shift dialog offers the ones on other days for copying). */
  shifts: SlotDto[]
  stations: SlotStationsDto
  /** All stations of the event. */
  eventStations: StationDto[]
}>()
const emit = defineEmits<{ refresh: [], deleted: [] }>()

const { locale } = useI18n()
const slotApi = useSlotApi()
const editing = ref(false)
const adding = ref(false)
const confirmDelete = ref(false)
const busy = ref(false)
const errorKey = ref<string | null>(null)

const dateText = computed(() => formatDate(new Date(props.shift.startsAt), props.event.timezone, locale.value as Locale))
const timesText = computed(() => shiftTimes(props.shift, props.event.timezone))
const phaseKey = computed(() => phaseLabelKey(props.shift.phase))
const available = computed(() => availableStations(props.eventStations, props.stations.stations))

function onShiftSaved() {
  editing.value = false
  emit('refresh')
}

function onStationAdded() {
  adding.value = false
  emit('refresh')
}

async function remove() {
  if (busy.value) return
  busy.value = true
  errorKey.value = null
  try {
    await slotApi.remove(props.event.id, props.shift.id)
    emit('deleted')
  }
  catch (err) {
    errorKey.value = errorMessageKey((err as { code?: string } | null)?.code)
    confirmDelete.value = false
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="shift-view">
    <header class="head">
      <h1 class="h2">
        {{ shift.name }}
      </h1>
      <p class="text-muted">
        <span data-test="shift-day">{{ dateText }}</span>
        {{ ' ' }}
        <span data-test="shift-times">{{ timesText }}</span>
        <span
          v-if="phaseKey"
          class="phase"
          data-test="shift-phase"
        >{{ $t(`days.phase.${phaseKey}`) }}</span>
      </p>
      <div class="actions">
        <button
          type="button"
          class="button secondary"
          data-test="edit-shift"
          @click="editing = true"
        >
          {{ $t('shiftView.edit') }}
        </button>
        <button
          v-if="!confirmDelete"
          type="button"
          class="button danger"
          data-test="delete-shift"
          @click="confirmDelete = true"
        >
          {{ $t('shiftView.delete') }}
        </button>
        <template v-else>
          <span class="text-sm">{{ $t('shiftView.deleteQuestion') }}</span>
          <button
            type="button"
            class="button danger"
            data-test="delete-shift-confirm"
            :disabled="busy"
            @click="remove"
          >
            {{ $t('shiftView.deleteConfirm') }}
          </button>
          <button
            type="button"
            class="button secondary"
            data-test="delete-shift-cancel"
            @click="confirmDelete = false"
          >
            {{ $t('shiftView.deleteCancel') }}
          </button>
        </template>
      </div>
      <p
        v-if="errorKey"
        class="error"
        role="alert"
        data-test="error"
      >
        {{ $t(errorKey) }}
      </p>
    </header>

    <h2 class="h3">
      {{ $t('stations.title') }}
    </h2>
    <ul class="rows">
      <StationRow
        v-for="s in stations.stations"
        :key="`${s.id}-${s.required}`"
        :event-id="event.id"
        :slot-id="shift.id"
        :station="s"
        @changed="emit('refresh')"
      />
      <li
        class="floater"
        data-test="floater-row"
      >
        <span class="name">{{ $t('stations.floater') }}</span>
        <span class="text-muted text-sm">{{ $t('stations.floaterHint') }}</span>
      </li>
    </ul>
    <p
      v-if="stations.stations.length === 0"
      class="text-muted"
      data-test="no-stations"
    >
      {{ $t('stations.none') }}
    </p>
    <div class="actions">
      <button
        type="button"
        class="button"
        data-test="add-station"
        @click="adding = true"
      >
        {{ $t('stations.add') }}
      </button>
    </div>

    <ShiftDialog
      v-if="editing"
      :event="event"
      :day="slotLocalTimes(shift, event.timezone).date"
      :shifts="shifts"
      :shift="shift"
      @saved="onShiftSaved"
      @cancelled="editing = false"
    />
    <StationAddDialog
      v-if="adding"
      :event-id="event.id"
      :slot-id="shift.id"
      :available="available"
      @saved="onStationAdded"
      @cancelled="adding = false"
    />
  </section>
</template>

<style scoped>
.shift-view {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.head {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.phase {
  margin-left: var(--spacing-sm);
  font-weight: 600;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: 0;
  margin: 0;
  list-style: none;
}

.floater {
  display: flex;
  flex-direction: column;
  padding: var(--spacing-md);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius);
}

.name {
  font-weight: 600;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-md);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text);
}

.button.danger {
  background: var(--color-danger);
  color: var(--color-on-primary);
}

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
