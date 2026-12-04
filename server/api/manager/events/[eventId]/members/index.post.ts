import { addMembers } from '#modules/events';
import { ADD_MEMBER_RESULT } from '#shared/domain';
import { addMembersInputSchema } from '#shared/schemas';
import { defineManagerHandler } from '../../../../../utils/handlers';

// Invalid addresses and too many distinct addresses are answered by the service before anything is written.
export default defineManagerHandler({ body: addMembersInputSchema }, async (ctx) => {
  const results = await addMembers(ctx.deps, { eventId: ctx.eventId, ...ctx.body });
  const count = (kind: string) => results.filter(r => r.result === kind).length;
  return {
    added: count(ADD_MEMBER_RESULT.ADDED),
    promoted: count(ADD_MEMBER_RESULT.PROMOTED),
    alreadyMember: count(ADD_MEMBER_RESULT.ALREADY_MEMBER),
    results,
  };
});
