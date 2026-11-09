// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import { boundariesConfig } from './eslint.boundaries.mjs'
import { i18nConfig } from './eslint.i18n.mjs'

export default withNuxt(
  { ignores: ['tests/lint-fixtures/**'] },
  boundariesConfig(),
  i18nConfig(),
)
