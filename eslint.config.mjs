// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs';
import { boundariesConfig } from './eslint.boundaries.mjs';
import { enumConfig } from './eslint.enum.mjs';
import { sharedAliasConfig } from './eslint.shared-alias.mjs';
import { clientBundleConfig } from './eslint.client-bundle.mjs';
import { i18nConfig, i18nLocalesConfig } from './eslint.i18n.mjs';

export default withNuxt(
  { ignores: ['tests/lint-fixtures/**'] },
  boundariesConfig(),
  i18nConfig(),
  ...i18nLocalesConfig(),
  enumConfig(),
  ...sharedAliasConfig(),
  clientBundleConfig(),
  // Always braces, also for one-line bodies, and every statement ends with a semicolon.
  {
    files: ['**/*.{ts,mts,js,mjs,vue}'],
    rules: {
      'curly': ['error', 'all'],
      '@stylistic/brace-style': ['error', 'stroustrup', { allowSingleLine: false }],
      '@stylistic/semi': ['error', 'always'],
    },
  },
);
