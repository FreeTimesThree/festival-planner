import type { ObjectValues } from '#shared/types';

export const INVITATION_STATE = { QUEUED: 'queued', SENT: 'sent', FAILED: 'failed' } as const;
export type InvitationState = ObjectValues<typeof INVITATION_STATE>;
