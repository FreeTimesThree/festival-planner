import { ESLint } from 'eslint';
import vueParser from 'vue-eslint-parser';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { i18nConfig } from '../../eslint.i18n.mjs';

const dir = 'tests/lint-fixtures/i18n';

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.vue'], languageOptions: { parser: vueParser } },
    i18nConfig([`${dir}/*.vue`]),
  ],
});

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${dir}/${file}`]);
  return result!.messages;
}

describe('i18n lint', () => {
  it('rejects raw text in a template', async () => {
    const messages = await violations('raw-text.vue');
    expect(messages.map(m => m.ruleId)).toEqual(['@intlify/vue-i18n/no-raw-text']);
  });

  it('allows a template that uses a key', async () => {
    expect(await violations('with-key.vue')).toEqual([]);
  });
});
