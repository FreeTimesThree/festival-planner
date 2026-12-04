import { fileURLToPath } from 'node:url';

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@nuxt/eslint', '@nuxtjs/i18n'],
  devtools: { enabled: false },
  css: ['~/assets/css/main.css'],
  alias: { '#modules': fileURLToPath(new URL('./server/modules', import.meta.url)) },
  devServer: { port: 3100 },
  compatibilityDate: '2025-07-15',
  // Nitro scans server/modules/ for Nitro modules; ours are plain code, and re-exporting files clash on its `setup` patching.
  nitro: { ignore: ['modules/**'] },
  typescript: { strict: true },
  // Appended to Nuxt's own PostCSS plugins; Nuxt's default order keeps cssnano last, so the wrapper runs before minification.
  postcss: { plugins: { [fileURLToPath(new URL('./scripts/postcss-component-layer.ts', import.meta.url))]: {} } },
  eslint: { config: { stylistic: true } },
  i18n: {
    locales: [
      { code: 'de', language: 'de-DE', file: 'de.json' },
      { code: 'en', language: 'en-GB', file: 'en.json' },
    ],
    defaultLocale: 'de',
    strategy: 'no_prefix',
    detectBrowserLanguage: false,
  },
});
