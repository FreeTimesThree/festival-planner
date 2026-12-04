import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { sharedAliasConfig } from '../../eslint.shared-alias.mjs';

const dir = 'tests/lint-fixtures/shared-alias';

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.ts'], languageOptions: { parser: tsParser } },
    ...sharedAliasConfig([`${dir}/*.ts`], [`${dir}/shared/**/*.ts`]),
  ],
});

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${dir}/${file}`]);
  return result!.messages.map(m => m.ruleId);
}

describe('shared alias', () => {
  it('rejects a relative import into shared', async () => {
    expect(await violations('relative.ts')).toEqual(['no-restricted-imports']);
  });

  it('accepts #shared/...', async () => {
    expect(await violations('alias.ts')).toEqual([]);
  });

  it('rejects a cross-folder relative import inside shared', async () => {
    expect(await violations('shared/time/cross-folder.ts')).toEqual(['no-restricted-imports']);
  });

  it('accepts a sibling import inside shared', async () => {
    expect(await violations('shared/time/sibling.ts')).toEqual([]);
  });
});
