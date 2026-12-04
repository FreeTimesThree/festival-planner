<script setup lang="ts">
import { ref } from 'vue';
import { EVENT_STATUS, MEMBER_ROLE } from '#shared/domain';
import type { EventStatus } from '#shared/domain';
import { createMemberAddForm } from '~/utils/team-page';

// Add people by address: one or a pasted list, as helper or manager. The notice tells when invitations are sent, depending on the event status.
// State and checks live in `createMemberAddForm`. The page reloads the list on `saved`.
const props = defineProps<{ eventId: string, startOpen: boolean, eventStatus: EventStatus }>();
const emit = defineEmits<{ saved: [] }>();

// The form is a disclosure: open at first only when asked (empty team), then it stays as the manager left it.
const open = ref(props.startOpen);

const form = createMemberAddForm({ eventId: props.eventId, api: useMemberApi() });

async function submit() {
  if (await form.save()) {
    emit('saved');
  }
}
</script>

<template>
  <details
    class="add"
    data-test="add-details"
    :open="open"
    @toggle="open = ($event.target as HTMLDetailsElement).open"
  >
    <summary>{{ $t('members.add.title') }}</summary>
    <form
      class="form"
      data-test="add-form"
      autocomplete="off"
      @submit.prevent="submit"
    >
      <p
        v-if="eventStatus !== EVENT_STATUS.ARCHIVED"
        class="text-muted text-sm"
        data-test="notice"
      >
        {{ $t(`members.add.notice.${eventStatus}`) }}
      </p>

      <fieldset class="roles">
        <legend>{{ $t('members.add.role') }}</legend>
        <label class="choice">
          <input
            v-model="form.role.value"
            type="radio"
            name="member-role"
            :value="MEMBER_ROLE.HELPER"
            data-test="role-helper"
          >
          {{ $t('members.role.helper') }}
        </label>
        <label class="choice">
          <input
            v-model="form.role.value"
            type="radio"
            name="member-role"
            :value="MEMBER_ROLE.MANAGER"
            data-test="role-manager"
          >
          {{ $t('members.role.manager') }}
        </label>
      </fieldset>

      <label for="member-addresses">{{ $t('members.add.addresses') }}</label>
      <textarea
        id="member-addresses"
        v-model="form.text.value"
        rows="5"
        aria-describedby="member-addresses-hint member-addresses-preview"
        data-test="addresses"
      />
      <p
        id="member-addresses-hint"
        class="text-muted text-sm"
      >
        {{ $t('members.add.hint') }}
      </p>

      <p
        id="member-addresses-preview"
        class="preview text-sm"
        role="status"
        data-test="preview"
      >
        <span data-test="valid-count">{{ $t('members.add.valid', { count: form.parsed.value.validCount }) }}</span>
        <span
          :class="{ 'text-danger': form.parsed.value.invalidAddresses.length > 0 }"
          data-test="invalid-count"
        >{{ $t('members.add.invalid', { count: form.parsed.value.invalidAddresses.length }) }}</span>
        <span
          :class="{ 'text-danger': form.parsed.value.overLimit }"
          data-test="counter"
        >{{ $t('members.add.counter', { count: form.parsed.value.validCount, max: form.limit }) }}</span>
      </p>
      <ul
        v-if="form.parsed.value.invalidAddresses.length > 0"
        class="invalid text-sm text-danger"
        data-test="invalid-list"
      >
        <li
          v-for="a in form.parsed.value.invalidAddresses"
          :key="a"
        >
          {{ a }}
        </li>
      </ul>
      <p
        v-if="form.hintKey.value"
        class="error"
        data-test="hint"
      >
        {{ $t(`members.add.${form.hintKey.value}`) }}
      </p>

      <p
        v-if="form.errorKey.value"
        class="error"
        role="alert"
        data-test="error"
      >
        {{ $t(form.errorKey.value) }}
      </p>
      <div
        v-if="form.result.value"
        role="status"
        data-test="result"
      >
        <p>
          {{ $t('members.add.result', { added: form.result.value.added, promoted: form.result.value.promoted, alreadyMember: form.result.value.alreadyMember }) }}
        </p>
        <ul class="results text-sm">
          <li
            v-for="r in form.result.value.results"
            :key="r.personId"
            data-test="result-row"
          >
            <span class="result-address">{{ r.address }}</span>
            <span class="text-muted">{{ $t(`members.add.resultOf.${r.result}`) }}</span>
          </li>
        </ul>
      </div>

      <div class="actions">
        <button
          type="submit"
          class="button"
          data-test="save"
          :disabled="!form.canSave.value"
        >
          {{ $t('members.add.save') }}
        </button>
      </div>
    </form>
  </details>
</template>

<style scoped>
.roles {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm) var(--spacing-lg);
  padding: 0;
  margin: 0;
  border: 0;
}

.roles legend {
  padding: 0;
  margin-bottom: var(--spacing-sm);
}

.choice {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-height: var(--tap-target);
}

.add {
  width: 100%;
  max-width: 1024px;
  margin-inline: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  overflow: hidden;
}

.add summary {
  min-height: var(--tap-target);
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--color-primary-soft);
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.add summary::-webkit-details-marker {
  display: none;
}

/* Triangle: points right while closed, down while open. */
.add summary::before {
  content: '';
  flex: none;
  border-block: 0.35rem solid transparent;
  border-inline-start: 0.6rem solid currentcolor;
  transition: transform 0.15s;
}

.add[open] summary {
  border-bottom: 1px solid var(--color-border);
}

.add[open] summary::before {
  transform: rotate(90deg);
}

.add summary:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .add summary::before {
    transition: none;
  }
}

textarea {
  background: var(--color-bg);
}

.form {
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.preview {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
  margin: 0;
}

.invalid,
.results {
  margin: 0;
  padding-left: var(--spacing-lg);
}

.results li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

.result-address {
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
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
