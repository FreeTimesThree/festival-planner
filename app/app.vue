<script setup lang="ts">
const { locale } = useI18n()

useHead({ htmlAttrs: { lang: locale } })
</script>

<template>
  <div>
    <NuxtRouteAnnouncer />
    <NuxtPage />
    <footer>
      <a
        href="/licenses.html"
        target="_blank"
        rel="noopener"
      >{{ $t('footer.licenses') }}</a>
    </footer>
  </div>
</template>
