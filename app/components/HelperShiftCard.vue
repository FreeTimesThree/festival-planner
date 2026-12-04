<script setup lang="ts">
import type { HelperCardView } from '~/utils/helper-day-view';

// One shift card of the helper view. The parent owns the actions and reacts to the events.
defineProps<{ card: HelperCardView, busy: boolean }>();
const emit = defineEmits<{ signUp: [], signOut: [], switch: [] }>();
</script>

<template>
  <li
    class="card"
    :class="{ dimmed: card.dimmed, mine: card.mine }"
    data-test="card"
    :data-shift="card.shift.id"
  >
    <div class="head">
      <span
        class="time"
        data-test="time"
      >{{ card.time }}</span>
      <span
        class="fill"
        :class="card.fill.level"
        data-test="fill"
        :title="$t('helper.fillTitle', { count: card.shift.count, capacity: card.shift.capacity })"
      >
        {{ card.fill.label }}
        <span
          v-if="card.fill.full"
          class="full-word"
          data-test="full-word"
        >{{ $t('helper.full') }}</span>
      </span>
    </div>
    <p
      v-if="card.mine"
      class="own"
      data-test="own"
    >
      {{ $t('helper.mine') }}
    </p>
    <div
      v-if="card.mine && card.mates.length > 0"
      class="mates"
      data-test="mates"
    >
      <p>{{ $t('helper.mates') }}</p>
      <ul class="mate-list">
        <li
          v-for="(mate, i) in card.mates"
          :key="i"
          data-test="mate"
        >
          {{ mate ?? $t('helper.mateUnnamed') }}
        </li>
      </ul>
    </div>
    <button
      v-if="card.action === 'signUp'"
      type="button"
      class="button"
      data-test="sign-up"
      :disabled="busy"
      @click="emit('signUp')"
    >
      {{ $t('helper.signUp') }}
    </button>
    <button
      v-else-if="card.action === 'signOut'"
      type="button"
      class="button secondary"
      data-test="sign-out"
      :disabled="busy"
      @click="emit('signOut')"
    >
      {{ $t('helper.signOut') }}
    </button>
    <button
      v-else-if="card.action === 'switch' && card.switchFrom"
      type="button"
      class="button"
      data-test="switch"
      :disabled="busy"
      @click="emit('switch')"
    >
      {{ $t('helper.switch') }}
      <span class="switch-from">{{ $t('helper.switchFrom', { station: card.switchFrom.stationName, time: card.switchFrom.time }) }}</span>
    </button>
    <p
      v-else-if="card.action === 'blocked'"
      class="hint"
      data-test="blocked"
    >
      {{ $t('helper.blocked') }}
    </p>
  </li>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  font-size: 1rem;
}

.card.mine {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

/* Greyed out but readable: the text colour stays, only the surface changes. */
.card.dimmed {
  background: var(--color-border-soft);
  border-style: dashed;
}

.head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.time {
  font-weight: 600;
}

.fill.full {
  font-weight: 600;
}

.mate-list {
  margin: 0;
  padding-left: var(--spacing-lg);
}

.full-word {
  margin-left: var(--spacing-xs);
  font-weight: 600;
}

.own {
  font-weight: 600;
}

.mates,
.hint {
  color: var(--color-text);
}

.button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: var(--tap-target);
  padding: var(--spacing-xs) var(--spacing-lg);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font: inherit;
  cursor: pointer;
}

.button.secondary {
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text);
}

.button:disabled {
  opacity: 0.6;
}

.switch-from {
  font-size: 0.875rem;
}
</style>
