<script setup lang="ts">
import { MEMBER_ROLE } from '#shared/domain'
import { createMemberAddForm } from '~/utils/team-page'

// Add people by address: one or a pasted list, as helper or manager. Nobody is notified (mail comes later).
// State and checks live in `createMemberAddForm`. The page reloads the list on `saved`.
const props = defineProps<{ eventId: string }>()
const emit = defineEmits<{ saved: [] }>()

const form = createMemberAddForm({ eventId: props.eventId, api: useMemberApi() })

async function submit() {
  if (await form.save()) emit('saved')
}
</script>

<template>
  <form
    class="form"
    data-test="add-form"
    autocomplete="off"
    @submit.prevent="submit"
  >
    <h2 class="h3">
      {{ $t('members.add.title') }}
    </h2>
    <p
      class="text-muted text-sm"
      data-test="notice"
    >
      {{ $t('members.add.notice') }}
    </p>

    <label for="member-role">{{ $t('members.add.role') }}</label>
    <select
      id="member-role"
      v-model="form.role.value"
      data-test="role"
    >
      <option :value="MEMBER_ROLE.HELPER">
        {{ $t('members.role.helper') }}
      </option>
      <option :value="MEMBER_ROLE.MANAGER">
        {{ $t('members.role.manager') }}
      </option>
    </select>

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
</template>

<style scoped>
.form {
  max-width: 1024px;
  margin-inline: auto;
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
