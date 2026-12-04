import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkApiWrappers } from '../helpers/api-wrappers';

const API_DIR = fileURLToPath(new URL('../../server/api', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'api-wrappers-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(temp, 'case-'));
  for (const [name, source] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), source);
  }
  return dir;
}

describe('server/api wrappers', () => {
  it('every real route file uses the wrapper of its folder', () => {
    expect(checkApiWrappers(API_DIR)).toEqual([]);
  });

  it('reports a file without a wrapper', () => {
    const dir = fixture({ 'me/bare.get.ts': 'export default () => ({ ok: true })\n' });
    expect(checkApiWrappers(dir)).toHaveLength(1);
  });

  it('reports the wrong wrapper for a folder and a public wrapper outside auth/', () => {
    const dir = fixture({
      'manager/a.get.ts': 'export default defineHelperHandler(() => 1)\n',
      'me/b.get.ts': 'export default definePublicHandler(() => 1)\n',
      'platform/c.get.ts': 'export default definePlatformHandler(() => 1)\n',
      'auth/d.get.ts': 'export default definePublicHandler(() => 1)\n',
      'other/e.get.ts': 'export default defineSessionHandler(() => 1)\n',
    });
    const problems = checkApiWrappers(dir);
    expect(problems).toHaveLength(4);
    expect(problems.some(p => p.startsWith('manager/a.get.ts'))).toBe(true);
    expect(problems.some(p => p.includes('definePublicHandler outside auth/'))).toBe(true);
    expect(problems.some(p => p.startsWith('other/e.get.ts'))).toBe(true);
  });
});
