import vueI18n from '@intlify/eslint-plugin-vue-i18n';

// Raw text in Vue templates is an error: all UI texts live in i18n/locales.
export function i18nConfig(files = ['app/**/*.vue']) {
  return {
    files,
    plugins: { '@intlify/vue-i18n': vueI18n },
    rules: { '@intlify/vue-i18n/no-raw-text': 'error' },
  };
}

// Locale files must have the same keys (the parity test additionally checks placeholders).
export function i18nLocalesConfig(localeDir = 'i18n/locales/*.json') {
  return [
    ...vueI18n.configs['flat/base'],
    {
      files: [localeDir],
      settings: { 'vue-i18n': { localeDir, messageSyntaxVersion: '^11.0.0' } },
      rules: { '@intlify/vue-i18n/no-missing-keys-in-other-locales': 'error' },
    },
  ];
}
