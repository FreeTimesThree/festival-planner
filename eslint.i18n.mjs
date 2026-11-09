import vueI18n from '@intlify/eslint-plugin-vue-i18n'

// Raw text in Vue templates is an error: all UI texts live in i18n/locales.
export function i18nConfig(files = ['app/**/*.vue']) {
  return {
    files,
    plugins: { '@intlify/vue-i18n': vueI18n },
    rules: { '@intlify/vue-i18n/no-raw-text': 'error' },
  }
}
