<script setup lang="ts">
import { computed } from 'vue'
import type { MemberDto } from '~/composables/api-types'
import { MEMBER_ROLE } from '#shared/domain'
import { memberRoleLabelKey, sortMembers } from '~/utils/member-list'
import { createTeamActions, createTeamFilter, memberActions } from '~/utils/team-page'

// Members of the event with filter, remove, role change and login release. The page loads the rows and reloads on `refresh`.
// State and decisions live in `createTeamActions` and `createTeamFilter`.
const props = defineProps<{ eventId: string, members: MemberDto[] }>()
const emit = defineEmits<{ refresh: [] }>()

const actions = createTeamActions({ eventId: props.eventId, api: useMemberApi() })
const sorted = computed(() => sortMembers(props.members))
const filter = createTeamFilter(() => sorted.value)

async function done(changed: Promise<boolean>) {
  if (await changed) emit('refresh')
}

function focusElement(vnode: { el: unknown }) {
  (vnode.el as HTMLElement | null)?.focus()
}
</script>

<template>
  <section class="list">
    <div class="filter">
      <label for="team-filter">{{ $t('members.filter.label') }}</label>
      <div class="filter-field">
        <input
          id="team-filter"
          v-model="filter.query.value"
          type="search"
          autocomplete="off"
          data-test="filter"
        >
        <button
          v-if="filter.active.value"
          type="button"
          class="button secondary"
          data-test="filter-clear"
          @click="filter.clear()"
        >
          {{ $t('members.filter.clear') }}
        </button>
      </div>
      <p
        class="sr-only"
        role="status"
        data-test="filter-count"
      >
        {{ $t('members.filter.count', { count: filter.shown.value.length, total: members.length }) }}
      </p>
    </div>

    <p
      v-if="actions.removal.value && actions.removal.value.deleted === 0"
      class="status"
      role="status"
      data-test="removed"
    >
      <span>{{ $t('members.removed', { address: actions.removal.value.address }) }}</span>
      <button
        type="button"
        class="button secondary"
        data-test="undo"
        :disabled="actions.busy.value"
        @click="done(actions.undo())"
      >
        {{ $t('members.undo') }}
      </button>
    </p>
    <p
      v-else-if="actions.removal.value"
      class="status"
      role="status"
      data-test="removed-with-signups"
    >
      {{ $t('members.removedWithSignups', { address: actions.removal.value.address, count: actions.removal.value.deleted }) }}
    </p>
    <p
      v-if="actions.errorKey.value"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(actions.errorKey.value) }}
    </p>

    <ul
      v-if="filter.shown.value.length > 0"
      class="rows"
    >
      <li
        v-for="m in filter.shown.value"
        :key="m.personId"
        class="row"
        data-test="member-row"
        @keydown.esc="actions.cancelRemove()"
      >
        <div class="info">
          <span
            class="name"
            data-test="member-address"
          >{{ m.address }}</span>
          <span
            v-if="m.name"
            class="text-muted text-sm"
            data-test="member-name"
          >{{ m.name }}</span>
          <span
            class="text-sm"
            data-test="member-role"
          >{{ $t(memberRoleLabelKey(m)) }}</span>
          <span
            v-if="memberActions(m).canRelease"
            class="text-sm text-danger"
            data-test="login-status"
          >{{ $t(`members.loginStatus.${m.loginStatus}`) }}</span>
        </div>

        <div
          v-if="actions.confirmingId.value === m.personId"
          class="actions"
        >
          <span class="text-sm">{{ $t('members.removeQuestion', { count: m.assignmentCount }) }}</span>
          <button
            type="button"
            class="button danger"
            data-test="remove-confirm"
            :disabled="actions.busy.value"
            @click="done(actions.confirmRemove(m))"
          >
            {{ $t('members.removeConfirm') }}
          </button>
          <button
            type="button"
            class="button secondary"
            data-test="remove-cancel"
            @vue:mounted="focusElement"
            @click="actions.cancelRemove()"
          >
            {{ $t('members.cancel') }}
          </button>
        </div>
        <div
          v-else
          class="actions"
        >
          <button
            v-if="memberActions(m).canRelease"
            type="button"
            class="button secondary"
            data-test="release"
            :disabled="actions.busy.value"
            @click="done(actions.release(m))"
          >
            {{ $t('members.release') }}<span class="sr-only"> {{ m.address }}</span>
          </button>
          <button
            v-if="memberActions(m).canChangeRole && !m.isManager"
            type="button"
            class="button secondary"
            data-test="make-manager"
            :disabled="actions.busy.value"
            @click="done(actions.setRole(m, MEMBER_ROLE.MANAGER))"
          >
            {{ $t('members.makeManager') }}<span class="sr-only"> {{ m.address }}</span>
          </button>
          <button
            v-if="memberActions(m).canChangeRole && m.isManager"
            type="button"
            class="button secondary"
            data-test="make-helper"
            :disabled="actions.busy.value"
            @click="done(actions.setRole(m, MEMBER_ROLE.HELPER))"
          >
            {{ $t('members.makeHelper') }}<span class="sr-only"> {{ m.address }}</span>
          </button>
          <button
            v-if="memberActions(m).canRemove"
            type="button"
            class="button danger"
            data-test="remove"
            :disabled="actions.busy.value"
            @click="done(actions.requestRemove(m))"
          >
            {{ $t('members.remove') }}<span class="sr-only"> {{ m.address }}</span>
          </button>
        </div>
      </li>
    </ul>
    <p
      v-else-if="members.length > 0"
      class="text-muted"
      data-test="no-match"
    >
      {{ $t('members.filter.empty') }}
    </p>
    <p
      v-else
      class="text-muted"
      data-test="no-members"
    >
      {{ $t('members.empty') }}
    </p>
  </section>
</template>

<style scoped>
.list {
  max-width: 1024px;
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.filter {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.filter-field {
  display: flex;
  gap: var(--spacing-sm);
}

.filter-field input {
  flex: 1;
  min-height: var(--tap-target);
}

.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-md);
  margin: 0;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: 0;
  margin: 0;
  list-style: none;
}

.row {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
}

.info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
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

@media (min-width: 40rem) {
  .row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}
</style>
