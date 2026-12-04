import { MAX_MEMBERS_PER_REQUEST } from '#shared/domain';
import type { MemberDto } from '~/composables/api-types';

/** Longest accepted address (same bound as the shared address rule). */
const MAX_ADDRESS_LENGTH = 254;

// Same pattern as zod's default `z.email()` (checked against `addressSchema` in tests/shared), kept here so the client bundle stays free of Zod.
const ADDRESS_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** Plain check of a trimmed, lower-cased address. */
export function isValidAddress(address: string): boolean {
  return address.length <= MAX_ADDRESS_LENGTH && ADDRESS_PATTERN.test(address);
}

export interface ParsedMemberList {
  /** Distinct entries in input order (trimmed, lower case), valid and invalid. */
  entries: { address: string, valid: boolean }[]
  validAddresses: string[]
  invalidAddresses: string[]
  /** Number of distinct valid entries. */
  validCount: number
  overLimit: boolean
}

// `"Bar, Foo" <a@x.de>`: a quoted name (may contain commas) before the bracket.
const QUOTED_NAME_ENTRY = /"[^"]*"\s*<([^<>]*)>/g;
// `Foo Bar <a@x.de>`: the name runs from the previous newline, comma or semicolon to the bracket.
const PLAIN_NAME_ENTRY = /[^\n\r,;<>]*<([^<>]*)>/g;

/** Address-book entries `name <address>` become the plain address; the name is dropped and never kept. */
function stripNames(text: string): string {
  return text.replace(QUOTED_NAME_ENTRY, ' $1 ').replace(PLAIN_NAME_ENTRY, ' $1 ');
}

/**
 * Splits pasted text on newline, comma, semicolon and whitespace; normalises and de-duplicates case-insensitively.
 * Address-book entries (`Foo Bar <a@x.de>`, `"Bar, Foo" <a@x.de>`) are reduced to the address first; words
 * that are no address stay in the list as invalid entries.
 */
export function parseMemberList(text: string): ParsedMemberList {
  const seen = new Set<string>();
  const entries: ParsedMemberList['entries'] = [];
  for (const raw of stripNames(text).split(/[\s,;]+/)) {
    const address = raw.trim().toLowerCase();
    if (address === '' || seen.has(address)) {
      continue;
    }
    seen.add(address);
    entries.push({ address, valid: isValidAddress(address) });
  }
  const validAddresses = entries.filter(e => e.valid).map(e => e.address);
  return {
    entries,
    validAddresses,
    invalidAddresses: entries.filter(e => !e.valid).map(e => e.address),
    validCount: validAddresses.length,
    overLimit: validAddresses.length > MAX_MEMBERS_PER_REQUEST,
  };
}

/** Rows whose address or name contains the trimmed query, case-insensitively; an empty query returns all rows. */
export function filterMembers<T extends Pick<MemberDto, 'address' | 'name'>>(rows: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return rows;
  }
  return rows.filter(r => r.address.toLowerCase().includes(needle) || (r.name ?? '').toLowerCase().includes(needle));
}

export const MEMBER_ROLE_LABEL = {
  OWNER: 'members.role.owner',
  MANAGER: 'members.role.manager',
  HELPER: 'members.role.helper',
} as const;

/** Locale key of the role label of a row (the owner shows as owner even though they also manage). */
export function memberRoleLabelKey(row: Pick<MemberDto, 'isOwner' | 'isManager'>): string {
  if (row.isOwner) {
    return MEMBER_ROLE_LABEL.OWNER;
  }
  return row.isManager ? MEMBER_ROLE_LABEL.MANAGER : MEMBER_ROLE_LABEL.HELPER;
}

const rank = (row: Pick<MemberDto, 'isOwner' | 'isManager'>) => (row.isOwner ? 0 : row.isManager ? 1 : 2);
const sortName = (row: Pick<MemberDto, 'name' | 'address'>) => (row.name?.trim() || row.address).toLowerCase();

/** Owner first, then managers, then helpers; within a group by name, else address. Returns a new array. */
export function sortMembers<T extends Pick<MemberDto, 'isOwner' | 'isManager' | 'name' | 'address'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    rank(a) - rank(b) || sortName(a).localeCompare(sortName(b)) || a.address.localeCompare(b.address));
}
