<template>
  <footer class="app-footer">
    <a
      href="/licenses.html"
      target="_blank"
      rel="noopener"
    >{{ $t('footer.licenses') }}</a>
    <span class="text-muted">{{ $t('footer.credit') }}</span>
  </footer>
</template>

<style scoped>
.app-footer {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm) var(--spacing-lg);
  justify-content: center;
  padding: var(--spacing-lg) var(--spacing-md);
  font-size: var(--text-sm);
  border-top: 1px solid var(--color-border-soft);
}
</style>
