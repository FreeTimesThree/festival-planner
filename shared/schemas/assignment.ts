import { z } from 'zod';

export const assignmentInputSchema = z.object({
  shiftId: z.uuid({ error: 'assignment.shiftIdInvalid' }),
});

export type AssignmentInput = z.input<typeof assignmentInputSchema>;
export type AssignmentOutput = z.output<typeof assignmentInputSchema>;
