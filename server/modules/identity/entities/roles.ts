import type { ObjectValues } from '#shared/types';

export const ROLE = { HELPER: 'helper', MANAGER: 'manager', OWNER: 'owner', PLATFORM: 'platform' } as const;
export type Role = ObjectValues<typeof ROLE>;

/** Owner implies manager implies helper. PLATFORM is not derived from membership. */
export function hasRole(flags: { isManager: boolean, isOwner: boolean }, required: Role): boolean {
  switch (required) {
    case ROLE.HELPER: return true;
    case ROLE.MANAGER: return flags.isManager || flags.isOwner;
    case ROLE.OWNER: return flags.isOwner;
    default: return false;
  }
}
