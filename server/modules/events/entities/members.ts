// Pure membership rules of an event: what an add or a role change does to the flags, who may be removed.
// Error messages carry no address or name (ids and counts only).
import { ERROR_CODE, ADD_MEMBER_RESULT, MAX_MEMBERS_PER_REQUEST, MEMBER_ROLE } from '#shared/domain';
import type { AddMemberResult, MemberRole } from '#shared/domain';
import { normalizeAddress } from '#shared/schemas/address';

export interface MemberFlags { isManager: boolean, isOwner: boolean }

/** Unknown person id, or a person who is not a member of this event (same denial for both). */
export class MemberNotFoundError extends Error {
  readonly code = ERROR_CODE.MEMBER_NOT_FOUND;

  constructor() {
    super('Member not found in this event');
    this.name = 'MemberNotFoundError';
  }
}

/** The owner's membership is never changed or removed here. */
export class OwnerProtectedError extends Error {
  readonly code = ERROR_CODE.OWNER_PROTECTED;

  constructor() {
    super('The owner of the event cannot be changed or removed');
    this.name = 'OwnerProtectedError';
  }
}

/** A manager is first set back to helper (`setMemberRole`), only then can the membership end. */
export class MemberIsManagerError extends Error {
  readonly code = ERROR_CODE.MEMBER_IS_MANAGER;

  constructor() {
    super('Withdraw the manager role before removing the member');
    this.name = 'MemberIsManagerError';
  }
}

export class TooManyMembersError extends Error {
  readonly code = ERROR_CODE.TOO_MANY_MEMBERS;

  constructor(readonly count: number, readonly max: number = MAX_MEMBERS_PER_REQUEST) {
    super(`Too many addresses in one request (${count}, at most ${max})`);
    this.name = 'TooManyMembersError';
  }
}

/** At least one entry is not a valid address; `positions` are the 0-based indexes in the raw input. */
export class InvalidAddressError extends Error {
  readonly code = ERROR_CODE.INVALID_ADDRESS;

  constructor(readonly positions: number[]) {
    super(`Invalid address at ${positions.length} position(s)`);
    this.name = 'InvalidAddressError';
  }
}

/**
 * Normalises every raw entry (trim, lower case, address rule) and drops duplicates, keeping the first
 * occurrence's order. Throws `InvalidAddressError` if any entry is invalid, then `TooManyMembersError` if
 * more than the limit of distinct addresses remain.
 */
export function normalizeAddressList(raw: readonly string[]): string[] {
  const invalid: number[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    const address = normalizeAddress(entry);
    if (address === null) {
      invalid.push(index);
    }
    else {
      seen.add(address);
    }
  });
  if (invalid.length > 0) {
    throw new InvalidAddressError(invalid);
  }
  if (seen.size > MAX_MEMBERS_PER_REQUEST) {
    throw new TooManyMembersError(seen.size);
  }
  return [...seen];
}

/**
 * Adding a person with a role: a non-member is added, a helper added as manager is promoted, everything
 * else (manager or owner added as helper, same role again) stays as it is.
 */
export function applyAdd(current: MemberFlags | null, role: MemberRole): { result: AddMemberResult, flags: MemberFlags } {
  if (!current) {
    return { result: ADD_MEMBER_RESULT.ADDED, flags: { isManager: role === MEMBER_ROLE.MANAGER, isOwner: false } };
  }
  if (role === MEMBER_ROLE.MANAGER && !current.isManager && !current.isOwner) {
    return { result: ADD_MEMBER_RESULT.PROMOTED, flags: { ...current, isManager: true } };
  }
  return { result: ADD_MEMBER_RESULT.ALREADY_MEMBER, flags: current };
}

/** Helper to manager or back; the owner cannot be changed. */
export function applyRoleChange(current: MemberFlags, role: MemberRole): MemberFlags {
  if (current.isOwner) {
    throw new OwnerProtectedError();
  }
  return { isManager: role === MEMBER_ROLE.MANAGER, isOwner: false };
}

/** Only a helper's membership can end: the owner never, a manager only after the role was withdrawn. */
export function assertRemovable(current: MemberFlags): void {
  if (current.isOwner) {
    throw new OwnerProtectedError();
  }
  if (current.isManager) {
    throw new MemberIsManagerError();
  }
}
