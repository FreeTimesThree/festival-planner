<script setup lang="ts">
import type { Locale } from '#shared/domain'
import type { EventDto } from '~/composables/api-types'
import { eventDateRange, eventMeta, eventRoleKey } from '~/utils/event-list'

defineProps<{ events: EventDto[], locale: Locale }>()
</script>

<template>
  <p
    v-if="events.length === 0"
    class="text-muted"
    data-test="empty"
  >
    {{ $t('events.empty') }}
  </p>
  <ul
    v-else
    class="list"
  >
    <li
      v-for="event in events"
      :key="event.id"
      class="entry"
      data-test="event"
    >
      <NuxtLink
        :to="`/manager/events/${encodeURIComponent(event.id)}`"
        class="name"
      >
        {{ event.name }}
      </NuxtLink>
      <span class="meta">
        {{ eventMeta(eventDateRange(event, locale), $t(`events.status.${event.status}`), $t(`events.role.${eventRoleKey(event)}`)) }}
      </span>
    </li>
  </ul>
</template>

<style scoped>
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.entry {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.name {
  font-weight: 600;
}

.meta {
  color: var(--color-text-muted, inherit);
  font-size: 0.875rem;
}
</style>
