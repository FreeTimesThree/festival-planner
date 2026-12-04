import { listEventsForPerson } from '#modules/events';
import { defineSessionHandler } from '../../../utils/handlers';
import { eventResponse } from '../../../utils/event-response';

export default defineSessionHandler(async (ctx) => {
  const rows = await listEventsForPerson(ctx.deps, ctx.auth.person.id);
  return rows.map(row => eventResponse(row, row));
});
