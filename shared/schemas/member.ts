import { z } from 'zod';
import { MEMBER_ROLE } from '#shared/domain';

/** Generous technical bound on raw lines; the real limit (distinct addresses) is checked by the events service. */
export const MAX_RAW_ADDRESSES = 10000;

const roleSchema = z.enum([MEMBER_ROLE.HELPER, MEMBER_ROLE.MANAGER], { error: 'member.roleInvalid' });

/**
 * Add members. Entries stay raw strings: the service normalises them and answers an invalid one with
 * `invalid_address` (positions only), so the address rule is not applied here.
 */
export const addMembersInputSchema = z.object({
  addresses: z
    .array(z.string({ error: 'member.addressInvalid' }), { error: 'member.addressesRequired' })
    .min(1, { error: 'member.addressesRequired' })
    .max(MAX_RAW_ADDRESSES, { error: 'member.addressesTooMany' }),
  role: roleSchema,
});

export const memberRoleInputSchema = z.object({ role: roleSchema });

export type AddMembersInput = z.input<typeof addMembersInputSchema>;
export type MemberRoleInput = z.input<typeof memberRoleInputSchema>;
