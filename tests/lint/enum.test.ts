import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { enumConfig } from '../../eslint.enum.mjs';

const dir = 'tests/lint-fixtures/enum';

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.ts'], languageOptions: { parser: tsParser } },
    enumConfig([`${dir}/*.ts`]),
  ],
});

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${dir}/${file}`]);
  return result!.messages;
}

describe('TypeScript enums', () => {
  it('rejects a TypeScript enum', async () => {
    const messages = await violations('uses-enum.ts');
    expect(messages.map(m => m.ruleId)).toEqual(['no-restricted-syntax']);
  });

  it('allows an as const object', async () => {
    expect(await violations('as-const.ts')).toEqual([]);
  });
});
