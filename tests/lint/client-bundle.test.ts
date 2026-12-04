import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { clientBundleConfig } from '../../eslint.client-bundle.mjs';

const dir = 'tests/lint-fixtures/client-bundle';

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.ts'], languageOptions: { parser: tsParser } },
    clientBundleConfig([`${dir}/*.ts`]),
  ],
});

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${dir}/${file}`]);
  return result!.messages.map(m => m.ruleId);
}

describe('client bundle imports', () => {
  it('rejects a value import from #shared/schemas', async () => {
    expect(await violations('value.ts')).toEqual(['no-restricted-imports']);
  });

  it('accepts a type import from #shared/schemas and other #shared imports', async () => {
    expect(await violations('type-only.ts')).toEqual([]);
  });

  it('still rejects a relative import into shared', async () => {
    expect(await violations('relative.ts')).toEqual(['no-restricted-imports']);
  });
});
