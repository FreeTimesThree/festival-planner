import { z } from 'zod';

export const personNameSchema = z
  .string({ error: 'person.nameRequired' })
  .trim()
  .min(1, { error: 'person.nameRequired' })
  .max(100, { error: 'person.nameTooLong' });
