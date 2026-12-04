<script setup lang="ts">
import { computed } from 'vue';
import type { MemberDto } from '~/composables/api-types';
import { MEMBER_ROLE } from '#shared/domain';
import { memberRoleLabelKey, sortMembers } from '~/utils/member-list';
import { createTeamActions, createTeamFilter, memberActions } from '~/utils/team-page';

// Members of the event with filter, remove, role change and login release. The page loads the rows and reloads on `refresh`.
// State and decisions live in `createTeamActions` and `createTeamFilter`.
const props = defineProps<{ eventId: string, members: MemberDto[] }>();
const emit = defineEmits<{ refresh: [] }>();

const actions = createTeamActions({ eventId: props.eventId, api: useMemberApi() });
const sorted = computed(() => sortMembers(props.members));
const filter = createTeamFilter(() => sorted.value);
// Two sections: managers (the owner included) and helpers; an empty section is hidden.
const groups = computed(() => [
  { key: 'managers', titleKey: 'members.groups.managers', rows: filter.shown.value.filter(m => m.isManager || m.isOwner) },
  { key: 'helpers', titleKey: 'members.groups.helpers', rows: filter.shown.value.filter(m => !m.isManager && !m.isOwner) },
].filter(g => g.rows.length > 0));

async function done(changed: Promise<boolean>) {
  if (await changed) {
    emit('refresh');
  }
}

function focusElement(vnode: { el: unknown }) {
  (vnode.el as HTMLElement | null)?.focus();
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

    <section
      v-for="g in groups"
      :key="g.key"
      class="group"
      :data-test="`group-${g.key}`"
      :aria-labelledby="`team-group-${g.key}`"
    >
      <h2
        :id="`team-group-${g.key}`"
        class="h3"
      >
        {{ $t(g.titleKey, { count: g.rows.length }) }}
      </h2>
      <ul class="rows">
        <li
          v-for="m in g.rows"
          :key="m.personId"
          class="row"
          :class="{ manager: m.isManager || m.isOwner }"
          data-test="member-row"
          @keydown.esc="actions.cancelRemove()"
        >
          <span
            class="name"
            data-test="member-address"
          >{{ m.address }}</span>
          <div class="meta">
            <span
              class="text-sm"
              data-test="member-role"
            >{{ $t(memberRoleLabelKey(m)) }}</span>
            <span
              v-if="m.name"
              class="text-muted text-sm"
              data-test="member-name"
            >{{ m.name }}</span>
            <span
              v-if="memberActions(m).canRelease"
              class="text-sm text-danger"
              data-test="login-status"
            >{{ $t(`members.loginStatus.${m.loginStatus}`) }}</span>
            <span
              v-if="!m.isOwner && m.invitationStatus !== 'none'"
              class="text-sm"
              data-test="invitation-status"
            >{{ $t(`members.invitationStatus.${m.invitationStatus}`) }}</span>
          </div>

          <div
            v-if="actions.confirmingId.value === m.personId"
            class="actions confirm"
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
              v-if="memberActions(m).canResend"
              type="button"
              class="button secondary"
              data-test="resend"
              :disabled="actions.busy.value"
              @click="done(actions.resend(m))"
            >
              {{ $t('members.resend') }}<span class="sr-only"> {{ m.address }}</span>
            </button>
            <button
              v-if="memberActions(m).canChangeRole && !m.isManager"
              type="button"
              class="button secondary"
              data-test="make-manager"
              :disabled="actions.busy.value"
              @click="done(actions.setRole(m, MEMBER_ROLE.MANAGER))"
            >
              <svg
                class="icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              ><path d="M12 19V5M5 12l7-7 7 7" /></svg>
              <span aria-hidden="true">{{ $t('members.managerShort') }}</span>
              <span class="sr-only">{{ $t('members.makeManager') }} {{ m.address }}</span>
            </button>
            <button
              v-if="memberActions(m).canChangeRole && m.isManager"
              type="button"
              class="button secondary"
              data-test="make-helper"
              :disabled="actions.busy.value"
              @click="done(actions.setRole(m, MEMBER_ROLE.HELPER))"
            >
              <svg
                class="icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              ><path d="M12 5v14M5 12l7 7 7-7" /></svg>
              <span aria-hidden="true">{{ $t('members.helperShort') }}</span>
              <span class="sr-only">{{ $t('members.makeHelper') }} {{ m.address }}</span>
            </button>
            <button
              v-if="memberActions(m).canRemove"
              type="button"
              class="button danger"
              data-test="remove"
              :disabled="actions.busy.value"
              @click="done(actions.requestRemove(m))"
            >
              <svg
                class="icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              ><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" /></svg>
              <span class="sr-only">{{ $t('members.remove') }} {{ m.address }}</span>
            </button>
          </div>
        </li>
      </ul>
    </section>
    <p
      v-if="groups.length === 0 && members.length > 0"
      class="text-muted"
      data-test="no-match"
    >
      {{ $t('members.filter.empty') }}
    </p>
    <p
      v-if="members.length === 0"
      class="text-muted"
      data-test="no-members"
    >
      {{ $t('members.empty') }}
    </p>
  </section>
</template>

<style scoped>
.list {
  width: 100%;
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
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
  gap: var(--spacing-sm);
  padding: 0;
  margin: 0;
  list-style: none;
}

.group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.group h2 {
  margin: 0;
}

.row.manager {
  border-left: 4px solid var(--color-accent);
  background: var(--color-accent-soft);
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--spacing-sm);
  align-items: end;
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
}

.meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.name {
  grid-column: 1 / -1;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}

.actions.confirm {
  grid-column: 1 / -1;
  justify-content: flex-start;
}

.icon {
  display: block;
  width: 1.25rem;
  height: 1.25rem;
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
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
