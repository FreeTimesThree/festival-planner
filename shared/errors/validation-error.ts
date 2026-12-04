import type { z } from 'zod';

/** Thrown by services when input fails a shared Zod schema. Carries the issues (messages are i18n keys). */
export class ValidationError extends Error {
  readonly code = 'validation_error';

  constructor(readonly issues: z.core.$ZodIssue[]) {
    super(`Validation failed: ${issues.map(i => i.message).join(', ')}`);
    this.name = 'ValidationError';
  }
}

/** Parses with a Zod schema and throws a ValidationError instead of a ZodError. */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(result.error.issues);
  }
  return result.data;
}
