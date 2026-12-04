import { listShifts } from '#modules/shifts';
import { defineManagerHandler } from '../../../../../utils/handlers';
import { shiftResponse } from '../../../../../utils/planning-response';

export default defineManagerHandler(async (ctx) => {
  const rows = await listShifts(ctx.deps.db, ctx.eventId);
  return rows.map(shiftResponse);
});
