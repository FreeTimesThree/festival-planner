import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { boundariesConfig } from '../../eslint.boundaries.mjs';

// The fixtures mirror server/modules so that the same rules run against example files.
const root = 'tests/lint-fixtures/server/modules';

const eslint = new ESLint({
  cwd: process.cwd(),
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.ts'], languageOptions: { parser: tsParser } },
    boundariesConfig(root, 'tests/lint-fixtures/tsconfig.json'),
  ],
});

async function violations(file: string) {
  const [result] = await eslint.lintFiles([`${root}/${file}`]);
  return result!.messages;
}

const RULE = ['boundaries/dependencies'];

describe('module boundaries', () => {
  describe('rule 1: other modules only through index.ts', () => {
    it('rejects an internal file (relative import)', async () => {
      expect((await violations('beta/imports-internal.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('rejects an internal file (#modules alias)', async () => {
      expect((await violations('beta/imports-internal-alias.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('allows index.ts (relative import)', async () => {
      expect(await violations('beta/imports-index.ts')).toEqual([]);
    });

    it('allows index.ts (#modules alias)', async () => {
      expect(await violations('beta/imports-index-alias.ts')).toEqual([]);
    });
  });

  describe('rule 2: entities import no other layer', () => {
    it('rejects entities importing outbound', async () => {
      expect((await violations('alpha/entities/imports-outbound.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('rejects entities importing service', async () => {
      expect((await violations('alpha/entities/imports-service.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('allows entities importing entities', async () => {
      expect(await violations('alpha/entities/imports-entities.ts')).toEqual([]);
    });
  });

  describe('rule 3: outbound imports neither inbound nor service', () => {
    it('rejects outbound importing service', async () => {
      expect((await violations('alpha/outbound/imports-service.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('rejects outbound importing inbound', async () => {
      expect((await violations('alpha/outbound/imports-inbound.ts')).map(m => m.ruleId)).toEqual(RULE);
    });

    it('allows outbound importing entities', async () => {
      expect(await violations('alpha/outbound/imports-entities.ts')).toEqual([]);
    });
  });

  describe('everything else inside a module is allowed', () => {
    it('allows inbound importing service', async () => {
      expect(await violations('alpha/inbound/handler.ts')).toEqual([]);
    });

    it('allows inbound importing entities', async () => {
      expect(await violations('alpha/inbound/imports-entities.ts')).toEqual([]);
    });

    it('allows service importing outbound', async () => {
      expect(await violations('alpha/service/uses-outbound.ts')).toEqual([]);
    });
  });
});
