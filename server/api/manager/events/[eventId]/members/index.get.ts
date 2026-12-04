// Member list of the event with the login status and invitation status of every row (the invitation
// state comes with the member query, no query per row).
// Decision (login status): included. Measured on the local database with 200 members: the whole list route
// takes about 5 to 10 ms, of which the status is one extra query for the open codes (`getLoginStatuses`,
// about 2 ms) plus in-memory limiter lookups. The per-person service (`getLoginStatus`) costs four queries
// per row, about 220 ms for 200 rows, which is why the list does not call it. The per-person `login-status`
// route stays for the single-row view.
import { getLoginStatuses } from '#modules/identity';
import { listMembers } from '#modules/events';
import { defineManagerHandler } from '../../../../../utils/handlers';

export default defineManagerHandler(async (ctx) => {
  const members = await listMembers(ctx.deps, ctx.eventId);
  const statuses = await getLoginStatuses(ctx.deps, members.map(m => m.address));
  return members.map(m => ({
    personId: m.personId,
    name: m.name,
    address: m.address,
    isManager: m.isManager,
    isOwner: m.isOwner,
    assignmentCount: m.assignmentCount,
    loginStatus: statuses.get(m.address),
    invitationStatus: m.invitationState ?? 'none',
  }));
});
