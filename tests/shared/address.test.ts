import { describe, expect, it } from 'vitest';
import { normalizeAddress } from '#shared/schemas';

describe('normalizeAddress', () => {
  it('trims and lower-cases', () => {
    expect(normalizeAddress('  Anna.Beispiel@Example.ORG ')).toBe('anna.beispiel@example.org');
  });

  it('keeps plus tags', () => {
    expect(normalizeAddress('Anna+Bike@example.org')).toBe('anna+bike@example.org');
  });

  it('accepts 254 characters', () => {
    const address = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.de`;
    expect(address.length).toBe(254);
    expect(normalizeAddress(address)).toBe(address);
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['missing @', 'anna.example.org'],
    ['space inside', 'an na@example.org'],
    ['255 characters', `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(59)}.de`],
  ])('rejects %s', (_name, input) => {
    expect(normalizeAddress(input)).toBeNull();
  });
});
