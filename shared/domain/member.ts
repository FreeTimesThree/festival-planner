import type { ObjectValues } from '#shared/types';

/** Most distinct addresses (after normalisation and de-duplication) one add request may carry. */
export const MAX_MEMBERS_PER_REQUEST = 1000;

/** Role chosen when adding or changing a member; the owner role is never assigned here. */
export const MEMBER_ROLE = { HELPER: 'helper', MANAGER: 'manager' } as const;
export type MemberRole = ObjectValues<typeof MEMBER_ROLE>;

/** Outcome per address of an add request. */
export const ADD_MEMBER_RESULT = { ADDED: 'added', PROMOTED: 'promoted', ALREADY_MEMBER: 'already_member' } as const;
export type AddMemberResult = ObjectValues<typeof ADD_MEMBER_RESULT>;
