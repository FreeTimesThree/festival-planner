import { z } from 'zod';

/** Mail address: trimmed, lower-cased, valid, at most 254 characters. Plus-tags are kept. */
export const addressSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export function normalizeAddress(input: string): string | null {
  const result = addressSchema.safeParse(input);
  return result.success ? result.data : null;
}
