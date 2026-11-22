<script setup lang="ts">
import { LOCALE } from '#shared/domain'
import { EVENT_ZONE, createEventForm } from '~/utils/event-form'

const flow = createEventForm(useEventApi())
const { values, busy, errorKey, canSave, shownErrors } = flow
const languages = [{ code: LOCALE.DE, label: 'Deutsch' }, { code: LOCALE.EN, label: 'English' }]

async function onSubmit() {
  const id = await flow.save()
  if (id) await navigateTo(`/manager/events/${encodeURIComponent(id)}`)
}
</script>

<template>
  <main class="page">
    <h1 class="h2">
      {{ $t('events.new.title') }}
    </h1>
    <form
      class="stack"
      data-test="form"
      @submit.prevent="onSubmit"
    >
      <label for="event-name">{{ $t('events.new.name') }}</label>
      <input
        id="event-name"
        v-model="values.name"
        type="text"
        maxlength="100"
        required
      >
      <p
        v-if="shownErrors.name"
        class="error"
      >
        {{ $t(`events.error.${shownErrors.name}`) }}
      </p>

      <label for="event-start">{{ $t('events.new.startDate') }}</label>
      <input
        id="event-start"
        v-model="values.startDate"
        type="date"
        required
      >
      <label for="event-start-time">{{ $t('events.new.startTime') }}</label>
      <input
        id="event-start-time"
        v-model="values.startTime"
        type="time"
        data-test="start-time"
      >
      <label for="event-end">{{ $t('events.new.endDate') }}</label>
      <input
        id="event-end"
        v-model="values.endDate"
        type="date"
        required
      >
      <label for="event-end-time">{{ $t('events.new.endTime') }}</label>
      <input
        id="event-end-time"
        v-model="values.endTime"
        type="time"
        data-test="end-time"
      >
      <p class="text-muted text-sm">
        {{ $t('events.new.timeHint') }}
      </p>
      <p class="text-muted text-sm">
        {{ $t('events.new.zone', { zone: EVENT_ZONE }) }}
      </p>
      <p
        v-if="shownErrors.startDate || shownErrors.endDate"
        class="error"
      >
        {{ $t(`events.error.${shownErrors.startDate ?? shownErrors.endDate}`) }}
      </p>

      <fieldset class="stack">
        <legend>{{ $t('events.new.languages') }}</legend>
        <label
          v-for="language in languages"
          :key="language.code"
          class="check"
        >
          <input
            type="checkbox"
            :checked="values.locales.includes(language.code)"
            :data-test="`locale-${language.code}`"
            @change="flow.toggleLocale(language.code, ($event.target as HTMLInputElement).checked)"
          >
          {{ language.label }}
        </label>
        <p
          v-if="shownErrors.locales"
          class="error"
        >
          {{ $t(`events.error.${shownErrors.locales}`) }}
        </p>
      </fieldset>

      <label for="event-default-locale">{{ $t('events.new.defaultLanguage') }}</label>
      <select
        id="event-default-locale"
        v-model="values.defaultLocale"
      >
        <option
          v-for="language in languages.filter(l => values.locales.includes(l.code))"
          :key="language.code"
          :value="language.code"
        >
          {{ language.label }}
        </option>
      </select>

      <p
        v-if="errorKey"
        class="error"
        role="alert"
        data-test="error"
      >
        {{ $t(errorKey) }}
      </p>
      <button
        type="submit"
        class="button"
        data-test="save"
        :disabled="!canSave || busy"
      >
        {{ $t('events.new.save') }}
      </button>
    </form>
  </main>
</template>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  border: 0;
  padding: 0;
}

input[type='text'],
input[type='date'],
input[type='time'],
select {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.check {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-height: var(--tap-target);
}

.button {
  min-height: var(--tap-target);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
