<script setup lang="ts">
import { createNameForm } from '~/utils/name-form';

// Form to enter or change the own name. The host closes it on `saved` and `cancelled`.
const props = defineProps<{ name: string | null }>();
const emit = defineEmits<{ saved: [], cancelled: [] }>();

const session = useSession();
const profileApi = useProfileApi();
const flow = createNameForm({
  name: props.name,
  save: profileApi.setName,
  refresh: session.refresh,
});

async function submit() {
  if (await flow.submit()) {
    emit('saved');
  }
}
</script>

<template>
  <form
    class="stack"
    data-test="name-form"
    autocomplete="off"
    @submit.prevent="submit"
  >
    <label for="person-name">{{ $t('profile.nameForm.label') }}</label>
    <input
      id="person-name"
      v-model="flow.value.value"
      type="text"
      autocomplete="nickname"
      aria-describedby="person-name-hint"
      data-test="name"
    >
    <p
      id="person-name-hint"
      class="text-muted text-sm"
      data-test="name-hint"
    >
      {{ $t('profile.nameForm.hint') }}
    </p>
    <p
      v-if="flow.shownErrorKey.value"
      class="error"
      data-test="name-error"
    >
      {{ $t(flow.shownErrorKey.value) }}
    </p>
    <p
      v-if="flow.serverErrorKey.value"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(flow.serverErrorKey.value) }}
    </p>
    <div class="actions">
      <button
        type="submit"
        class="button"
        data-test="save"
        :disabled="!flow.canSave.value"
      >
        {{ $t('profile.nameForm.save') }}
      </button>
      <button
        type="button"
        class="button secondary"
        data-test="cancel"
        @click="emit('cancelled')"
      >
        {{ $t('profile.nameForm.cancel') }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

input[type='text'] {
  min-height: var(--tap-target);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.button {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-lg);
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

.button:disabled {
  opacity: 0.6;
}

.error {
  color: var(--color-danger);
}
</style>
