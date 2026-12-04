<script setup lang="ts">
import { computed, ref } from 'vue';
import { EVENT_STATUS } from '#shared/domain';
import HelperDayView from '~/components/HelperDayView.vue';
import type { HelperPlanError } from '~/utils/helper-plan-state';
import { buildDays, defaultDayIndex } from '~/utils/day-overview';
import { conflictLabel } from '~/utils/helper-day-view';
import { errorMessageKey } from '~/utils/error-message-key';
import { dayIndexForQuery } from '~/utils/helper-start';

const route = useRoute();
const eventId = String(route.params.eventId);
const helperPlan = useHelperPlan(eventId);
const { plan } = helperPlan;
const { person } = useSession();
const nameDialog = useNameDialog();

const picked = ref<number | null>(null);
/** Error of the last action; cleared on a new action or another day, so an old error never lingers. */
const shownError = ref<HelperPlanError | null>(null);
const busy = ref(false);

const days = computed(() => (plan.value ? buildDays(plan.value.event, plan.value.shifts) : []));
const queryIndex = computed(() => dayIndexForQuery(days.value, route.query.day));
const selected = computed(() => picked.value ?? queryIndex.value ?? (plan.value ? defaultDayIndex(days.value, new Date(), plan.value.event.timezone) : 0));
const conflict = computed(() => (shownError.value?.conflict && plan.value ? conflictLabel(shownError.value.conflict, plan.value.event.timezone) : null));

function select(index: number) {
  shownError.value = null;
  picked.value = index;
}

async function run(action: () => Promise<boolean>, retry: () => Promise<void>) {
  shownError.value = null;
  busy.value = true;
  try {
    await action();
  }
  finally {
    busy.value = false;
  }
  const error = helperPlan.error.value;
  if (error?.code === 'name_required') {
    // Missing or stale name: ask for it, then repeat the action
    nameDialog.show(retry);
    return;
  }
  shownError.value = error;
}

async function signUp(shiftId: string): Promise<void> {
  if (!person.value?.name) {
    nameDialog.show(() => signUp(shiftId));
    return;
  }
  await run(() => helperPlan.signUp(shiftId), () => signUp(shiftId));
}

async function signOut(shiftId: string): Promise<void> {
  await run(() => helperPlan.signOut(shiftId), () => signOut(shiftId));
}

async function move(from: string, to: string): Promise<void> {
  await run(() => helperPlan.move(from, to), () => move(from, to));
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
        <HelperDayView
          :plan="plan"
          :selected="selected"
          :busy="busy"
          @select="select"
          @sign-up="signUp"
          @sign-out="signOut"
          @switch="move"
        />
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

.error {
  color: var(--color-danger);
}
</style>
