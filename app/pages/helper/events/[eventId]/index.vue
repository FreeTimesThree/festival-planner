<script setup lang="ts">
import { computed, ref } from 'vue';
import { EVENT_STATUS, type Locale } from '#shared/domain';
import type { ShiftDto } from '~/composables/api-types';
import type { HelperPlanError } from '~/utils/helper-plan-state';
import { dayHeading, fillStatus, shiftTimes } from '~/utils/day-overview';
import { conflictLabel } from '~/utils/helper-day-view';
import { groupOwnShifts, shiftCardState } from '~/utils/helper-plan';
import { shiftDayLink } from '~/utils/helper-start';
import { errorMessageKey } from '~/utils/error-message-key';

const route = useRoute();
const eventId = String(route.params.eventId);
const helperPlan = useHelperPlan(eventId);
const { plan } = helperPlan;
const { person } = useSession();
const nameDialog = useNameDialog();
const { locale } = useI18n();

const shownError = ref<HelperPlanError | null>(null);
const busy = ref(false);

const zone = computed(() => plan.value?.event.timezone ?? 'Europe/Berlin');
const groups = computed(() => (plan.value ? groupOwnShifts(plan.value.shifts, plan.value.mine, new Date(), zone.value) : { upcoming: [], past: [] }));
const conflict = computed(() => (shownError.value?.conflict && plan.value ? conflictLabel(shownError.value.conflict, zone.value) : null));
const missingName = computed(() => !!person.value && !person.value.name);

interface ShiftView {
  shift: ShiftDto
  station: string
  location: string | null
  description: string | null
  time: string
  fill: string
  mates: (string | null)[]
  running: boolean
  canSignOut: boolean
}

function view(shift: ShiftDto): ShiftView {
  const p = plan.value!;
  const now = new Date();
  const station = p.stations.find(s => s.id === shift.stationId);
  const state = shiftCardState(shift, { mine: p.mine, shifts: p.shifts, now, eventStatus: p.event.status });
  return {
    shift,
    station: station?.name ?? '',
    location: station?.location ?? null,
    description: station?.description ?? null,
    time: shiftTimes(shift, zone.value),
    fill: fillStatus(shift.count, shift.capacity).label,
    mates: p.mates.filter(m => m.shiftId === shift.id).map(m => m.name),
    running: state.started && new Date(shift.endsAt).getTime() > now.getTime(),
    canSignOut: state.action === 'signOut',
  };
}

const heading = (date: string) => dayHeading(date, zone.value, locale.value as Locale);

async function signOut(shiftId: string): Promise<void> {
  shownError.value = null;
  busy.value = true;
  try {
    await helperPlan.signOut(shiftId);
  }
  finally {
    busy.value = false;
  }
  const error = helperPlan.error.value;
  if (error?.code === 'name_required') {
    nameDialog.show(() => signOut(shiftId));
    return;
  }
  shownError.value = error;
}
</script>

<template>
  <main class="page">
    <p
      v-if="!plan && helperPlan.error.value"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey(helperPlan.error.value.code)) }}
    </p>
    <p
      v-else-if="!plan"
      data-test="loading"
    >
      {{ $t('helper.loading') }}
    </p>
    <template v-else>
      <h1 class="h2">
        {{ plan.event.name }}
      </h1>
      <p
        v-if="plan.event.status === EVENT_STATUS.CONCEPT"
        data-test="not-open"
      >
        {{ $t('helper.notOpen') }}
      </p>
      <template v-else>
        <p
          v-if="plan.event.status === EVENT_STATUS.ARCHIVED"
          class="text-muted"
          data-test="archived"
        >
          {{ $t('helper.archivedNote') }}
        </p>
        <div
          v-if="missingName"
          class="notice"
          data-test="no-name"
        >
          <p>{{ $t('helper.noName') }}</p>
          <button
            type="button"
            class="button"
            data-test="set-name"
            @click="nameDialog.show()"
          >
            {{ $t('helper.setName') }}
          </button>
        </div>
        <div
          v-if="shownError"
          class="error"
          role="alert"
          data-test="action-error"
        >
          <p>{{ $t(errorMessageKey(shownError.code)) }}</p>
          <p
            v-if="conflict"
            data-test="conflict"
          >
            {{ $t('helper.overlapDetails', { station: conflict.station, time: conflict.time }) }}
          </p>
        </div>

        <div
          v-if="groups.upcoming.length === 0 && groups.past.length === 0"
          data-test="empty"
        >
          <p>{{ $t('helper.noSignups') }}</p>
        </div>

        <section
          v-if="groups.upcoming.length > 0"
          data-test="upcoming"
        >
          <h2 class="h3">
            {{ $t('helper.upcomingShifts') }}
          </h2>
          <div
            v-for="day in groups.upcoming"
            :key="day.date"
            class="day"
          >
            <h3 class="day-heading">
              {{ heading(day.date) }}
            </h3>
            <ul class="list">
              <li
                v-for="item in day.items"
                :key="item.shift.id"
                class="card"
                :class="{ next: item.next }"
                data-test="shift"
                :data-shift="item.shift.id"
                :data-next="item.next ? 'true' : undefined"
              >
                <template
                  v-for="v in [view(item.shift)]"
                  :key="v.shift.id"
                >
                  <p
                    v-if="item.next"
                    class="badge"
                    data-test="next-badge"
                  >
                    {{ v.running ? $t('helper.runningShift') : $t('helper.nextShift') }}
                  </p>
                  <p
                    v-else-if="v.running"
                    class="badge"
                    data-test="running-badge"
                  >
                    {{ $t('helper.runningShift') }}
                  </p>
                  <p class="title">
                    <span data-test="station">{{ v.station }}</span>
                  </p>
                  <p
                    v-if="v.location"
                    data-test="location"
                  >
                    {{ v.location }}
                  </p>
                  <p
                    v-if="v.description"
                    data-test="description"
                  >
                    {{ v.description }}
                  </p>
                  <p data-test="time">
                    {{ v.time }}
                  </p>
                  <p data-test="fill">
                    {{ v.fill }}
                  </p>
                  <div
                    v-if="v.mates.length > 0"
                    data-test="mates"
                  >
                    <p>{{ $t('helper.mates') }}</p>
                    <ul class="mate-list">
                      <li
                        v-for="(mate, i) in v.mates"
                        :key="i"
                        data-test="mate"
                      >
                        {{ mate ?? $t('helper.mateUnnamed') }}
                      </li>
                    </ul>
                  </div>
                  <div class="actions">
                    <NuxtLink
                      :to="shiftDayLink(eventId, day.date)"
                      class="button secondary"
                      data-test="day-link"
                    >
                      {{ $t('helper.showDay') }}
                    </NuxtLink>
                    <button
                      v-if="v.canSignOut"
                      type="button"
                      class="button secondary"
                      data-test="sign-out"
                      :disabled="busy"
                      @click="signOut(v.shift.id)"
                    >
                      {{ $t('helper.signOut') }}
                    </button>
                  </div>
                </template>
              </li>
            </ul>
          </div>
        </section>

        <section
          v-if="groups.past.length > 0"
          data-test="past"
        >
          <h2 class="h3">
            {{ $t('helper.pastShifts') }}
          </h2>
          <div
            v-for="day in groups.past"
            :key="day.date"
            class="day"
          >
            <h3 class="day-heading">
              {{ heading(day.date) }}
            </h3>
            <ul class="list">
              <li
                v-for="item in day.items"
                :key="item.shift.id"
                class="card past"
                data-test="shift"
                :data-shift="item.shift.id"
              >
                <template
                  v-for="v in [view(item.shift)]"
                  :key="v.shift.id"
                >
                  <p class="title">
                    <span data-test="station">{{ v.station }}</span>
                  </p>
                  <p data-test="time">
                    {{ v.time }}
                  </p>
                  <NuxtLink
                    :to="shiftDayLink(eventId, day.date)"
                    class="button secondary"
                    data-test="day-link"
                  >
                    {{ $t('helper.showDay') }}
                  </NuxtLink>
                </template>
              </li>
            </ul>
          </div>
        </section>

        <NuxtLink
          :to="`/helper/events/${encodeURIComponent(eventId)}/shifts`"
          class="button"
          data-test="to-shifts"
        >
          {{ $t('helper.toShifts') }}
        </NuxtLink>
      </template>
    </template>
  </main>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding-block: var(--spacing-md);
  padding-inline: max(1%, 0.5rem);
  font-size: 1rem;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
}

.card.next {
  border: 2px solid var(--color-primary);
  background: var(--color-primary-soft);
}

.card.past {
  background: var(--color-border-soft);
}

.card p {
  margin: 0;
}

.badge,
.title {
  font-weight: 600;
}

.day-heading {
  font-size: 1rem;
}

.mate-list {
  margin: 0;
  padding-left: var(--spacing-lg);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

.notice {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--tap-target);
  padding: 0 var(--spacing-lg);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font: inherit;
  text-decoration: none;
  cursor: pointer;
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text);
}

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
