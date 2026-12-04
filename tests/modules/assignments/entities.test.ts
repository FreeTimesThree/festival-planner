import { describe, expect, it } from 'vitest';
import { findOverlap, helperMayChange, isFull, isManager } from '#modules/assignments/entities';

const d = (h: number) => new Date(Date.UTC(2026, 5, 1, h));

describe('findOverlap', () => {
  const items = [
    { id: 'b', startsAt: d(12), endsAt: d(14) },
    { id: 'a', startsAt: d(10), endsAt: d(12) },
    { id: 'c', startsAt: d(13), endsAt: d(15) },
  ];
  it('returns null for touching ranges (end exclusive)', () => {
    expect(findOverlap({ startsAt: d(8), endsAt: d(10) }, items)).toBeNull();
    expect(findOverlap({ startsAt: d(15), endsAt: d(16) }, items)).toBeNull();
  });
  it('returns the earliest conflicting item', () => {
    expect(findOverlap({ startsAt: d(11), endsAt: d(13) }, items)?.id).toBe('a');
    expect(findOverlap({ startsAt: d(12), endsAt: d(16) }, items)?.id).toBe('b');
  });
  it('returns null for empty list', () => {
    expect(findOverlap({ startsAt: d(1), endsAt: d(2) }, [])).toBeNull();
  });
});

describe('helperMayChange', () => {
  it('is false at exactly the shift start, true one ms before', () => {
    expect(helperMayChange(d(10), d(10))).toBe(false);
    expect(helperMayChange(new Date(d(10).getTime() - 1), d(10))).toBe(true);
    expect(helperMayChange(new Date(d(10).getTime() + 1), d(10))).toBe(false);
  });
});

describe('isFull (hard maximum)', () => {
  it.each([
    [0, false],
    [2, false],
    [3, true],
    [4, true],
  ])('capacity 3, current %i', (current, full) => {
    expect(isFull(3, current)).toBe(full);
  });
});

describe('isManager', () => {
  it('manager, owner, plain member', () => {
    expect(isManager({ isManager: true, isOwner: false })).toBe(true);
    expect(isManager({ isManager: false, isOwner: true })).toBe(true);
    expect(isManager({ isManager: false, isOwner: false })).toBe(false);
  });
});
