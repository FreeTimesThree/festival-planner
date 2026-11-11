import { ESLint } from 'eslint'
import tsParser from '@typescript-eslint/parser'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain mjs without types
import { boundariesConfig } from '../../eslint.boundaries.mjs'

// The fixtures mirror server/modules so that the same rules run against example files.
const root = 'tests/lint-fixtures/server/modules'

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.ts'], languageOptions: { parser: tsParser } },
    boundariesConfig(root),
  ],
})

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${root}/${file}`])
  return result!.messages
}

describe('module boundaries', () => {
  it('rejects a cross-module import of an internal file', async () => {
    const messages = await violations('beta/imports-internal.ts')
    expect(messages.map(m => m.ruleId)).toEqual(['boundaries/dependencies'])
  })

  it('allows a cross-module import of index.ts', async () => {
    expect(await violations('beta/imports-index.ts')).toEqual([])
  })

  it('rejects outbound importing service', async () => {
    const messages = await violations('alpha/outbound/imports-service.ts')
    expect(messages.map(m => m.ruleId)).toEqual(['boundaries/dependencies'])
  })

  it('allows inbound importing service', async () => {
    expect(await violations('alpha/inbound/handler.ts')).toEqual([])
  })

  it('allows service importing outbound', async () => {
    expect(await violations('alpha/service/uses-outbound.ts')).toEqual([])
  })

  it('rejects entities importing outbound', async () => {
    const messages = await violations('alpha/entities/imports-outbound.ts')
    expect(messages.map(m => m.ruleId)).toEqual(['boundaries/dependencies'])
  })
})
