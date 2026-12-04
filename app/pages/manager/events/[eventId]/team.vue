<script setup lang="ts">
import MemberAddForm from '~/components/MemberAddForm.vue';
import TeamList from '~/components/TeamList.vue';
import { errorMessageKey } from '~/utils/error-message-key';

const route = useRoute();
const memberApi = useMemberApi();
const eventApi = useEventApi();
const eventId = String(route.params.eventId);
const { data: event } = await useAsyncData(`team-event-${eventId}`, () => eventApi.get(eventId));
const { data: members, error, refresh } = await useAsyncData(`members-${eventId}`, () => memberApi.list(eventId));

const { person } = useSession();
const nameDialog = useNameDialog();
</script>

<template>
  <main class="wide">
    <h1 class="h2">
      {{ $t('members.title') }}
    </h1>
    <p
      v-if="error || !members || !event"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((error?.data as { code?: string } | undefined)?.code)) }}
    </p>
    <template v-else>
      <p
        v-if="person && !person.name"
        class="name-note"
        data-test="name-note"
      >
        {{ $t('profile.teamNote') }}
        <button
          type="button"
          class="link"
          data-test="name-note-open"
          @click="nameDialog.show()"
        >
          {{ $t('profile.myName') }}
        </button>
      </p>
      <MemberAddForm
        :event-id="eventId"
        :start-open="members.length <= 1"
        :event-status="event.status"
        @saved="refresh()"
      />
      <TeamList
        :event-id="eventId"
        :members="members"
        @refresh="refresh()"
      />
    </template>
  </main>
</template>

<style scoped>
.wide {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  padding-block: var(--spacing-md);
  padding-inline: var(--spacing-sm);
}

@media (min-width: 64rem) {
  .wide {
    padding-inline: var(--spacing-lg);
  }
}

.name-note {
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.link {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-sm);
  font: inherit;
  color: var(--color-primary-strong);
  background: none;
  border: 0;
  text-decoration: underline;
  cursor: pointer;
}

.error {
  color: var(--color-danger);
}
</style>
