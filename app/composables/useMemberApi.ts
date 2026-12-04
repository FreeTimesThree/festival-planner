import type { MemberAddResultDto, MemberDto, MemberInvitationDto, MemberRoleChangeDto } from './api-types';
import type { MemberRole } from '#shared/domain';

/**
 * Routes: `/api/manager/events/:eventId/members` (list, add) and `.../members/:personId` (set role, remove).
 * `remove` resolves without the `removedAssignments` count (the shared client drops the DELETE body).
 */
export function useMemberApi() {
  const api = useApiClient();
  const membersPath = (eventId: string) => `/api/manager/events/${encodeURIComponent(eventId)}/members`;
  const memberPath = (eventId: string, personId: string) => `${membersPath(eventId)}/${encodeURIComponent(personId)}`;

  return {
    list: (eventId: string) => api.get<MemberDto[]>(membersPath(eventId)),
    add: (eventId: string, addresses: string[], role: MemberRole) =>
      api.post<MemberAddResultDto>(membersPath(eventId), { addresses, role }),
    setRole: (eventId: string, personId: string, role: MemberRole) =>
      api.patch<MemberRoleChangeDto>(memberPath(eventId, personId), { role }),
    remove: (eventId: string, personId: string) => api.remove(memberPath(eventId, personId)),
    /** Sends the invitation again (ongoing events only); resolves with the new status (`queued`). */
    resendInvitation: (eventId: string, personId: string) =>
      api.post<MemberInvitationDto>(`${memberPath(eventId, personId)}/invitation`),
    /** Releases a locked login of the member (204, no body). */
    releaseLogin: (eventId: string, personId: string) => api.post<unknown>(`${memberPath(eventId, personId)}/login-release`),
  };
}
