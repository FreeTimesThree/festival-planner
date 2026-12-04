<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Locale } from '#shared/domain';
import EventForm from '~/components/EventForm.vue';
import type { EventDto, EventStatusInput } from '~/composables/api-types';
import { errorMessageKey } from '~/utils/error-message-key';
import { createEventForm, eventToFormValues } from '~/utils/event-form';
import { eventDateRange } from '~/utils/event-list';
import { eventActions, nextStep } from '~/utils/event-overview';

const props = withDefaults(defineProps<{ event: EventDto, hasStations?: boolean }>(), { hasStations: false });

const api = useEventApi();
const { locale } = useI18n();

const current = ref<EventDto>(props.event);
const editing = ref(false);
const statusBusy = ref(false);
const statusErrorKey = ref<string | null>(null);

const actions = computed(() => eventActions(current.value));
const next = computed(() => nextStep(current.value.id, props.hasStations));

// The edit form saves through `update`; its result replaces the shown event.
let flow = makeFlow();
function makeFlow() {
  return createEventForm({
    create: async (input) => {
      const saved = await api.update(current.value.id, input);
      current.value = saved;
      return saved;
    },
  }, eventToFormValues(current.value));
}

function startEdit() {
  flow = makeFlow();
  editing.value = true;
}

async function onSave() {
  if (await flow.save()) {
    editing.value = false;
    await refreshNuxtData('open-event'); // the header shows the event name
  }
}

async function setStatus(status: EventStatusInput) {
  statusBusy.value = true;
  statusErrorKey.value = null;
  try {
    current.value = await api.setStatus(current.value.id, status);
  }
  catch (err) {
    statusErrorKey.value = errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined);
  }
  finally {
    statusBusy.value = false;
  }
}
</script>

<template>
  <section class="overview">
    <h1 class="h2">
      {{ current.name }}
    </h1>
    <dl class="facts">
      <dt>{{ $t('overview.dates') }}</dt>
      <dd data-test="dates">
        {{ eventDateRange(current, locale as Locale) }}
      </dd>
      <dt>{{ $t('overview.languages') }}</dt>
      <dd data-test="languages">
        {{ $t('overview.languageList', { list: current.locales.map(l => $t(`overview.language.${l}`)).join(', '), default: $t(`overview.language.${current.defaultLocale}`) }) }}
      </dd>
      <dt>{{ $t('overview.status') }}</dt>
      <dd data-test="status">
        {{ $t(`events.status.${current.status}`) }}
      </dd>
    </dl>

    <div
      v-if="actions.nextSteps"
      class="steps"
      data-test="next-steps"
    >
      <h2 class="h3">
        {{ $t('overview.nextSteps.title') }}
      </h2>
      <ol>
        <li>{{ $t('overview.nextSteps.stations') }}</li>
        <li>{{ $t('overview.nextSteps.shifts') }}</li>
        <li>{{ $t('overview.nextSteps.open') }}</li>
      </ol>
    </div>

    <div class="buttons">
      <NuxtLink
        v-if="actions.nextSteps"
        :to="next.to"
        class="button"
        data-test="next-step"
      >
        {{ $t(next.labelKey) }}
      </NuxtLink>
      <button
        v-if="actions.edit && !editing"
        type="button"
        class="button secondary"
        data-test="edit"
        @click="startEdit"
      >
        {{ $t('overview.edit') }}
      </button>
    </div>
    <div
      v-if="actions.open || actions.backToConcept"
      class="buttons"
      data-test="status-actions"
    >
      <button
        v-if="actions.open"
        type="button"
        class="button secondary status"
        data-test="open"
        :disabled="statusBusy"
        @click="setStatus('ongoing')"
      >
        {{ $t('overview.open') }}
      </button>
      <button
        v-if="actions.backToConcept"
        type="button"
        class="button secondary status"
        data-test="back-to-concept"
        :disabled="statusBusy"
        @click="setStatus('concept')"
      >
        {{ $t('overview.backToConcept') }}
      </button>
    </div>
    <p
      v-if="statusErrorKey"
      class="error"
      role="alert"
      data-test="status-error"
    >
      {{ $t(statusErrorKey) }}
    </p>

    <EventForm
      v-if="editing && actions.edit"
      :values="flow.values"
      :shown-errors="flow.shownErrors.value"
      :error-key="flow.errorKey.value"
      :can-save="flow.canSave.value"
      :busy="flow.busy.value"
      :submit-label="$t('overview.save')"
      @submit="onSave"
      @toggle-locale="flow.toggleLocale"
    />
  </section>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--spacing-sm) var(--spacing-md);
  margin: 0;
}

.facts dt {
  color: var(--color-text-muted, inherit);
}

.facts dd {
  margin: 0;
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
  text-decoration: none;
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
}

.button.status {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
