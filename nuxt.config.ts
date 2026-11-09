// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@nuxt/eslint', '@nuxtjs/i18n'],
  devtools: { enabled: false },
  css: ['~/assets/css/reset.css', '~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  typescript: { strict: true },
  eslint: { config: { stylistic: true } },
  i18n: {
    locales: [{ code: 'de', language: 'de-DE', file: 'de.json' }],
    defaultLocale: 'de',
    strategy: 'no_prefix',
    detectBrowserLanguage: false,
  },
})
