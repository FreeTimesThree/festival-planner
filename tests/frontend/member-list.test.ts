import { describe, expect, it } from 'vitest';
import type { MemberDto } from '~/composables/api-types';
import { MAX_MEMBERS_PER_REQUEST } from '#shared/domain';
import { normalizeAddress } from '#shared/schemas';
import { filterMembers, isValidAddress, memberRoleLabelKey, parseMemberList, sortMembers } from '~/utils/member-list';

const row = (address: string, over: Partial<MemberDto> = {}): MemberDto => ({
  personId: address, name: null, address, isManager: false, isOwner: false, assignmentCount: 0, loginStatus: 'ok', invitationStatus: 'none', ...over,
});

describe('parseMemberList', () => {
  it('splits on newline, comma, semicolon and whitespace mixed', () => {
    const parsed = parseMemberList('a@x.de, b@x.de;c@x.de\nd@x.de\t e@x.de ;; \r\n');
    expect(parsed.validAddresses).toEqual(['a@x.de', 'b@x.de', 'c@x.de', 'd@x.de', 'e@x.de']);
  });

  it('lower-cases, trims and de-duplicates case-insensitively, keeping first position', () => {
    const parsed = parseMemberList('  Anna@X.de\nb@x.de\nANNA@x.DE');
    expect(parsed.validAddresses).toEqual(['anna@x.de', 'b@x.de']);
  });

  it('marks invalid entries and keeps them out of the valid count', () => {
    const parsed = parseMemberList('a@x.de nonsense b@@x.de');
    expect(parsed.invalidAddresses).toEqual(['nonsense', 'b@@x.de']);
    expect(parsed.validCount).toBe(1);
    expect(parsed.entries.map(e => e.valid)).toEqual([true, false, false]);
  });

  it('returns nothing for empty text', () => {
    expect(parseMemberList('  \n ').entries).toEqual([]);
  });

  it('counts the limit after de-duplication: max ok, one more over', () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@x.de`);
    expect(parseMemberList(make(MAX_MEMBERS_PER_REQUEST).join('\n')).overLimit).toBe(false);
    expect(parseMemberList(make(MAX_MEMBERS_PER_REQUEST + 1).join('\n')).overLimit).toBe(true);
    const withDuplicates = [...make(MAX_MEMBERS_PER_REQUEST), ...make(50).map(a => a.toUpperCase())];
    expect(parseMemberList(withDuplicates.join('\n')).overLimit).toBe(false);
  });

  it('does not count invalid entries against the limit', () => {
    const text = [...Array.from({ length: MAX_MEMBERS_PER_REQUEST }, (_, i) => `u${i}@x.de`), 'bad'].join('\n');
    expect(parseMemberList(text).overLimit).toBe(false);
  });
});

describe('isValidAddress agrees with the shared address rule', () => {
  const cases = [
    'a@x.de', 'anna.beispiel@example.org', 'anna+bike@example.org', 'o\'neil@example.org', 'a_b-c@sub.example.co.uk', 'x@y.io',
    'a1@b2.de', '1@2.de', `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.de`,
    `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(59)}.de`,
    '', 'plain', '@x.de', 'a@', 'a@x', 'a@x.d', 'a@@x.de', 'a b@x.de', '.a@x.de', 'a..b@x.de', 'a.@x.de', 'a@-x.de', 'a@x..de', 'a@x.de.', 'a@x_y.de', 'a@x.d1',
  ];
  it.each(cases)('%s', (input) => {
    expect(isValidAddress(input)).toBe(normalizeAddress(input) !== null);
  });
});

describe('filterMembers', () => {
  const rows = [row('anna@x.de', { name: 'Anna Berg' }), row('bob@y.de', { name: 'Robert' }), row('carl@z.de')];
  it('matches address and name case-insensitively with trimmed query', () => {
    expect(filterMembers(rows, ' Y.DE ').map(r => r.personId)).toEqual(['bob@y.de']);
    expect(filterMembers(rows, 'berg').map(r => r.personId)).toEqual(['anna@x.de']);
  });
  it('returns all for an empty query and none for a non-matching one', () => {
    expect(filterMembers(rows, '  ')).toHaveLength(3);
    expect(filterMembers(rows, 'zzz')).toEqual([]);
  });
});

describe('sortMembers and role labels', () => {
  it('orders owner, managers, helpers; by name, else address', () => {
    const rows = [
      row('h2@x.de', { name: 'Zoe' }), row('m@x.de', { isManager: true, name: 'Mia' }),
      row('a-helper@x.de'), row('o@x.de', { isManager: true, isOwner: true, name: 'Zed' }), row('h1@x.de', { name: 'Adam' }),
    ];
    expect(sortMembers(rows).map(r => r.personId)).toEqual(['o@x.de', 'm@x.de', 'a-helper@x.de', 'h1@x.de', 'h2@x.de']);
  });
  it('does not mutate the input', () => {
    const rows = [row('b@x.de'), row('a@x.de')];
    sortMembers(rows);
    expect(rows[0]!.address).toBe('b@x.de');
  });
  it('labels owner before manager', () => {
    expect(memberRoleLabelKey(row('a', { isOwner: true, isManager: true }))).toBe('members.role.owner');
    expect(memberRoleLabelKey(row('a', { isManager: true }))).toBe('members.role.manager');
    expect(memberRoleLabelKey(row('a'))).toBe('members.role.helper');
  });
});

describe('parseMemberList with address-book entries', () => {
  it('reduces `Name <address>` to the address and drops the name', () => {
    const parsed = parseMemberList('Foo Bar <Foo.Bar@somewhere.com>');
    expect(parsed.validAddresses).toEqual(['foo.bar@somewhere.com']);
    expect(parsed.invalidAddresses).toEqual([]);
  });

  it('keeps a quoted name with a comma together', () => {
    const parsed = parseMemberList('"Bar, Foo" <foo@x.de>, "Baz; Qux" <qux@x.de>');
    expect(parsed.entries.map(e => e.address)).toEqual(['foo@x.de', 'qux@x.de']);
    expect(parsed.invalidAddresses).toEqual([]);
  });

  it('accepts a bare bracketed address', () => {
    expect(parseMemberList('<a@x.de>').validAddresses).toEqual(['a@x.de']);
  });

  it('mixes bracket entries with plain addresses and separators', () => {
    const parsed = parseMemberList('Foo Bar <a@x.de>, b@x.de; Baz <c@x.de>\nd@x.de');
    expect(parsed.validAddresses).toEqual(['a@x.de', 'b@x.de', 'c@x.de', 'd@x.de']);
  });

  it('does not take the name of one entry from the previous line', () => {
    expect(parseMemberList('first@x.de\nSecond Person <second@x.de>').validAddresses).toEqual(['first@x.de', 'second@x.de']);
  });

  it('keeps a typo without @ visible as invalid', () => {
    const parsed = parseMemberList('Foo Bar <a@x.de>, typo.example.com, b@x.de');
    expect(parsed.invalidAddresses).toEqual(['typo.example.com']);
    expect(parsed.validAddresses).toEqual(['a@x.de', 'b@x.de']);
  });
});
