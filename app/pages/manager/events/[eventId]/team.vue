<script setup lang="ts">
import MemberAddForm from '~/components/MemberAddForm.vue'
import TeamList from '~/components/TeamList.vue'
import { errorMessageKey } from '~/utils/error-message-key'

const route = useRoute()
const memberApi = useMemberApi()
const eventApi = useEventApi()
const eventId = String(route.params.eventId)
const { data: event } = await useAsyncData(`team-event-${eventId}`, () => eventApi.get(eventId))
const { data: members, error, refresh } = await useAsyncData(`members-${eventId}`, () => memberApi.list(eventId))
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

.error {
  color: var(--color-danger);
}
</style>
