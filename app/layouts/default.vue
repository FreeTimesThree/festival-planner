<script setup lang="ts">
const { person, signOut } = useSession();
const { eventId, eventName } = useOpenEvent();
const route = useRoute();
const area = computed(() => (isHelperPath(route.path) ? 'helper' : 'manager'));

async function onSignOut() {
  await signOut();
  await navigateTo('/');
}
</script>

<template>
  <div class="layout">
    <AppHeader
      :signed-in="person !== null"
      :event-id="eventId"
      :event-name="eventName"
      :area="area"
      :name-missing="person !== null && !person.name"
      @sign-out="onSignOut"
    />
    <div class="layout-content">
      <slot />
    </div>
    <AppFooter />
  </div>
</template>

<style scoped>
.layout {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.layout-content {
  flex: 1;
  padding-top: calc(var(--header-height) + env(safe-area-inset-top));
}
</style>
