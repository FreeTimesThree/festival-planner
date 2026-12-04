<script setup lang="ts">
import type { Locale } from '#shared/domain';
import { errorMessageKey } from '~/utils/error-message-key';
import { helperHomeRedirect } from '~/utils/helper-start';

const eventApi = useEventApi();
const { locale } = useI18n();
const { data: events, error } = await useAsyncData('my-events', () => eventApi.listOwn());

// Exactly one event: go straight to it (replace, so Back does not bounce)
const target = helperHomeRedirect(events.value ?? []);
if (target) {
  await navigateTo(target, { replace: true });
}
</script>

<template>
  <main class="page">
    <h1 class="h2">
      {{ $t('helper.yourEvents') }}
    </h1>
    <p
      v-if="error"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(errorMessageKey((error.data as { code?: string } | undefined)?.code)) }}
    </p>
    <EventList
      v-else
      :events="events ?? []"
      :locale="locale as Locale"
      area="helper"
    />
  </main>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding-block: var(--spacing-md);
  padding-inline: max(1%, 0.5rem);
}

.error {
  color: var(--color-danger);
}
</style>
