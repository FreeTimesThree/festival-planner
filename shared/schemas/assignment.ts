import { z } from 'zod'

export const assignmentInputSchema = z.object({
  slotId: z.uuid({ error: 'assignment.slotIdInvalid' }),
  stationId: z.uuid({ error: 'assignment.stationIdInvalid' }),
})

export type AssignmentInput = z.input<typeof assignmentInputSchema>
export type AssignmentOutput = z.output<typeof assignmentInputSchema>
