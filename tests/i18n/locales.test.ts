import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diffLocaleKeys, flattenLocale } from '../../scripts/lib/locale-keys';

const load = (name: string) => JSON.parse(readFileSync(`i18n/locales/${name}.json`, 'utf8'));

describe('locale files', () => {
  const de = load('de');
  const en = load('en');

  it('de.json and en.json have identical keys and placeholders', () => {
    expect(diffLocaleKeys(de, en)).toEqual({ missingInB: [], extraInB: [], placeholderMismatch: [] });
  });
  it('has no empty values', () => {
    for (const messages of [de, en]) {
      for (const [key, value] of flattenLocale(messages)) {
        expect(value.trim(), key).not.toBe('');
      }
    }
  });
});

describe('diffLocaleKeys', () => {
  it('reports a missing key', () => {
    expect(diffLocaleKeys({ a: { b: 'x' }, c: 'y' }, { a: { b: 'x' } }).missingInB).toEqual(['c']);
  });
  it('reports an extra key', () => {
    expect(diffLocaleKeys({ a: 'x' }, { a: 'x', b: 'y' }).extraInB).toEqual(['b']);
  });
  it('reports a different placeholder', () => {
    expect(diffLocaleKeys({ a: 'Hi {name}' }, { a: 'Hi {user}' }).placeholderMismatch)
      .toEqual([{ key: 'a', a: ['name'], b: ['user'] }]);
  });
  it('accepts reordered placeholders', () => {
    expect(diffLocaleKeys({ a: '{x} {y}' }, { a: '{y} text {x}' })).toEqual({ missingInB: [], extraInB: [], placeholderMismatch: [] });
  });
});
