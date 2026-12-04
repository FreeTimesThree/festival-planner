import { describe, expect, expectTypeOf, it } from 'vitest';
import { bestLocale, DEFAULT_LOCALE, isLocale, LOCALE, type Locale } from '#shared/domain';
import { localeSchema } from '#shared/schemas';

describe('bestLocale', () => {
  it.each([
    ['en-GB,en;q=0.9,de;q=0.8', 'en'],
    ['de-DE,de;q=0.9', 'de'],
    ['en;q=0.5, de;q=0.8', 'de'],
    ['EN-us', 'en'],
    ['fr-FR,fr;q=0.9', null],
    ['*', null],
    ['', null],
    [undefined, null],
    ['de;q=0', null],
    ['fr,de;q=0.1', 'de'],
    ['de,en', 'de'],
  ])('%s -> %s', (header, expected) => {
    expect(bestLocale(header)).toBe(expected);
  });
  it('respects a restricted supported list', () => {
    expect(bestLocale('en,de;q=0.5', [LOCALE.DE])).toBe('de');
  });
});

describe('isLocale / default', () => {
  it('guards values', () => {
    expect(isLocale('de')).toBe(true);
    expect(isLocale('fr')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(DEFAULT_LOCALE).toBe('de');
  });
});

describe('localeSchema', () => {
  it('accepts de and en, rejects others', () => {
    expect(localeSchema.safeParse('de').success).toBe(true);
    expect(localeSchema.safeParse('en').success).toBe(true);
    expect(localeSchema.safeParse('fr').success).toBe(false);
    expect(localeSchema.safeParse('').success).toBe(false);
  });
  it('infers de | en', () => {
    expectTypeOf<ReturnType<typeof localeSchema.parse>>().toEqualTypeOf<'de' | 'en'>();
    expectTypeOf<Locale>().toEqualTypeOf<'de' | 'en'>();
  });
});
