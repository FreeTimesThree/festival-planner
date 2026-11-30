// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import { boundariesConfig } from './eslint.boundaries.mjs'
import { enumConfig } from './eslint.enum.mjs'
import { sharedAliasConfig } from './eslint.shared-alias.mjs'
import { i18nConfig, i18nLocalesConfig } from './eslint.i18n.mjs'

export default withNuxt(
  { ignores: ['tests/lint-fixtures/**'] },
  boundariesConfig(),
  i18nConfig(),
  ...i18nLocalesConfig(),
  enumConfig(),
  ...sharedAliasConfig(),
  // Always braces, also for one-line bodies.
  { files: ['**/*.{ts,mts,js,mjs,vue}'], rules: { 'curly': ['error', 'all'], '@stylistic/brace-style': ['error', 'stroustrup', { allowSingleLine: false }] } },
)
