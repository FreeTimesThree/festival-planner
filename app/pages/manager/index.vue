<script setup lang="ts">
import type { Locale } from '#shared/domain';
import { errorMessageKey } from '~/utils/error-message-key';
import { markNameOffered, shouldOfferName, wasNameOffered } from '~/utils/name-offer';

const eventApi = useEventApi();
const { locale } = useI18n();
const { data: events, error } = await useAsyncData('my-events', () => eventApi.listOwn());

// One-time offer to an owner without a name; remembered per person in this browser (storage may be missing).
const { person } = useSession();
const nameDialog = useNameDialog();
onMounted(() => {
  if (!person.value || !events.value) {
    return;
  }
  const offer = shouldOfferName({
    name: person.value.name,
    isOwner: events.value.some(event => event.isOwner),
    alreadyOffered: wasNameOffered(person.value.id),
  });
  if (offer) {
    markNameOffered(person.value.id);
    nameDialog.show();
  }
});
</script>

<template>
  <main class="page">
    <div class="head">
      <h1 class="h2">
        {{ $t('events.title') }}
      </h1>
      <NuxtLink
        to="/manager/events/new"
        class="button"
        data-test="create"
      >
        {{ $t('events.create') }}
      </NuxtLink>
    </div>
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
    />
  </main>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-lg);
}

.button {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
  text-decoration: none;
}

.error {
  color: var(--color-danger);
}
</style>
