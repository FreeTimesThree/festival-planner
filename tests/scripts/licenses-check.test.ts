import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { isSpdxAllowed } from '../../scripts/lib/spdx.mjs';
// @ts-expect-error plain mjs without types
import { checkLicenses } from '../../scripts/lib/licenses-check.mjs';

const allowlist: string[] = JSON.parse(readFileSync('licenses.allowlist.json', 'utf8'));

function group(license: string, name = 'pkg') {
  return { [license]: [{ name, versions: ['1.0.0'], license }] };
}

describe('licenses-check', () => {
  it('allows an allowlisted id', () => {
    expect(isSpdxAllowed('MIT', allowlist)).toBe(true);
  });
  it('rejects GPL-2.0-only', () => {
    expect(isSpdxAllowed('GPL-2.0-only', allowlist)).toBe(false);
  });
  it('allows OR when one side is allowed', () => {
    expect(isSpdxAllowed('(MIT OR GPL-3.0-only)', allowlist)).toBe(true);
  });
  it('rejects AND when one side is not allowed', () => {
    expect(isSpdxAllowed('(MIT AND GPL-2.0-only)', allowlist)).toBe(false);
  });
  it('lets AND bind stronger than OR', () => {
    expect(isSpdxAllowed('GPL-2.0-only AND MIT OR ISC', allowlist)).toBe(true);
    expect(isSpdxAllowed('GPL-2.0-only AND (MIT OR ISC)', allowlist)).toBe(false);
  });
  it('rejects unknown, missing, WITH and unparseable', () => {
    expect(isSpdxAllowed('Foo-1.0', allowlist)).toBe(false);
    expect(isSpdxAllowed('Unknown', allowlist)).toBe(false);
    expect(isSpdxAllowed('UNLICENSED', allowlist)).toBe(false);
    expect(isSpdxAllowed('', allowlist)).toBe(false);
    expect(isSpdxAllowed(undefined, allowlist)).toBe(false);
    expect(isSpdxAllowed('MIT WITH Classpath-exception-2.0', allowlist)).toBe(false);
    expect(isSpdxAllowed('(MIT', allowlist)).toBe(false);
    expect(isSpdxAllowed('MIT AND', allowlist)).toBe(false);
  });
  it('fails the check for a prod violation and names it', () => {
    const result = checkLicenses({ prod: group('GPL-2.0-only', 'bad'), dev: {}, allowlist });
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual([{ name: 'bad', version: '1.0.0', license: 'GPL-2.0-only' }]);
  });
  it('reports a dev-only violation but stays ok', () => {
    const result = checkLicenses({ prod: group('MIT'), dev: group('GPL-2.0-only', 'devbad'), allowlist });
    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.report.dev).toEqual([{ name: 'devbad', version: '1.0.0', license: 'GPL-2.0-only' }]);
  });
});

describe('own-license', () => {
  it('package.json license is GPL-3.0-or-later', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.license).toBe('GPL-3.0-or-later');
  });
  it('LICENSE exists and starts with the GPL title', () => {
    expect(existsSync('LICENSE')).toBe(true);
    const first = readFileSync('LICENSE', 'utf8').split('\n').find(l => l.trim() !== '');
    expect(first?.trim()).toBe('GNU GENERAL PUBLIC LICENSE');
  });
});
