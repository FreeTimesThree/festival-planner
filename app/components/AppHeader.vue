<script setup lang="ts">
import { computed, ref } from 'vue';
import NameDialog from '~/components/NameDialog.vue';
import { helperMenu } from '~/utils/helper-menu';
import { managerMenu } from '~/utils/manager-menu';

const props = defineProps<{
  signedIn: boolean
  eventId: string | null
  eventName: string | null
  /** Which menu to show; the layout derives it from the route path. */
  area?: 'manager' | 'helper'
  /** The signed-in person has no name yet (shows a hint at the profile entry). */
  nameMissing?: boolean
}>();

const emit = defineEmits<{ signOut: [] }>();

const entries = computed(() =>
  props.area === 'helper' ? helperMenu(props.eventId, props.eventName) : managerMenu(props.eventId, props.eventName),
);
const menuOpen = ref(false);
const profileOpen = ref(false);
const nameDialog = useNameDialog();

function onMyName() {
  profileOpen.value = false;
  nameDialog.show();
}

function onSignOut() {
  profileOpen.value = false;
  emit('signOut');
}
</script>

<template>
  <header class="app-header">
    <div class="bar">
      <template v-if="!signedIn">
        <NuxtLink
          to="/"
          class="title h4"
        >
          {{ $t('common.appTitle') }}
        </NuxtLink>
        <NuxtLink
          to="/login"
          class="tap"
          data-test="login"
        >
          {{ $t('auth.login') }}
        </NuxtLink>
      </template>

      <template v-else>
        <button
          v-if="entries.length"
          type="button"
          class="tap icon-button menu-button"
          data-test="menu-button"
          :aria-expanded="menuOpen"
          :aria-label="$t('nav.menu')"
          @click="menuOpen = !menuOpen"
        >
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <span
          v-else
          class="menu-button"
        />
        <div class="title-block">
          <NuxtLink
            to="/"
            class="title h4"
          >
            {{ $t('common.appTitle') }}
          </NuxtLink>
          <span
            v-if="eventName"
            class="event-name text-sm text-muted truncate"
          >{{ eventName }}</span>
        </div>
        <nav
          v-if="entries.length"
          class="desktop-nav"
          :aria-label="$t('nav.main')"
        >
          <NuxtLink
            v-for="entry in entries"
            :key="entry.to"
            :to="entry.to"
            class="tap"
          >
            {{ entry.label ?? $t(entry.labelKey) }}
          </NuxtLink>
        </nav>
        <button
          type="button"
          class="tap icon-button profile-button"
          data-test="profile-button"
          :aria-expanded="profileOpen"
          :aria-label="$t('auth.profile')"
          @click="profileOpen = !profileOpen"
        >
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="8"
              r="4"
            /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
          </svg>
        </button>
      </template>
    </div>

    <nav
      v-if="signedIn && menuOpen && entries.length"
      class="dropdown menu-dropdown"
      :aria-label="$t('nav.main')"
    >
      <NuxtLink
        v-for="entry in entries"
        :key="entry.to"
        :to="entry.to"
        class="tap"
        @click="menuOpen = false"
      >
        {{ entry.label ?? $t(entry.labelKey) }}
      </NuxtLink>
    </nav>
    <div
      v-if="signedIn && profileOpen"
      class="dropdown profile-dropdown"
    >
      <button
        type="button"
        class="tap"
        data-test="my-name"
        @click="onMyName"
      >
        {{ $t('profile.myName') }}
        <span
          v-if="nameMissing"
          class="name-missing text-sm"
          data-test="name-missing"
        >{{ $t('profile.nameMissing') }}</span>
      </button>
      <button
        type="button"
        class="tap"
        data-test="sign-out"
        @click="onSignOut"
      >
        {{ $t('auth.signOut') }}
      </button>
    </div>
    <NameDialog
      v-if="signedIn && nameDialog.open.value"
      @closed="nameDialog.hide()"
    />
  </header>
</template>

<style scoped>
.app-header {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10;
  padding-top: env(safe-area-inset-top);
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border-soft);
  box-shadow: var(--shadow-soft);
}

.bar {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  height: var(--header-height);
  padding: 0 var(--spacing-sm);
}

.title {
  color: var(--color-text);
  text-decoration: none;
}

.title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  line-height: 1.2;
}

.event-name {
  max-width: 100%;
}

.tap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--tap-target);
  min-width: var(--tap-target);
  padding: 0 var(--spacing-sm);
  font: inherit;
  color: var(--color-primary-strong);
  background: none;
  border: 0;
  cursor: pointer;
}

.icon-button {
  font-size: var(--text-xl);
}

.menu-button {
  min-width: var(--tap-target);
}

.desktop-nav {
  display: none;
}

.dropdown {
  display: flex;
  flex-direction: column;
  padding: var(--spacing-sm);
  background-color: var(--color-surface);
  border-top: 1px solid var(--color-border-soft);
}

.dropdown .tap {
  justify-content: flex-start;
}

.name-missing {
  margin-left: var(--spacing-sm);
  color: var(--color-danger);
}

.profile-dropdown {
  align-items: flex-end;
}

.profile-dropdown .tap {
  justify-content: flex-end;
}

@media (min-width: 64rem) {
  .bar {
    padding: 0 var(--spacing-lg);
    gap: var(--spacing-lg);
  }

  .menu-button {
    display: none;
  }

  .title-block {
    flex: 0 1 auto;
    align-items: flex-start;
    text-align: left;
  }

  /* Without a menu (no event open) nothing else fills the bar: push the profile button to the right edge */
  .profile-button {
    margin-left: auto;
  }

  .desktop-nav {
    display: flex;
    flex: 1;
    gap: var(--spacing-sm);
  }

  .menu-dropdown {
    display: none;
  }
}
</style>
