export type ObjectValues<T> = T[keyof T];

/** Values of an `as const` object as a non-empty tuple (for Zod and Drizzle `pgEnum`). */
export function objectValues<T extends Record<string, string>>(obj: T): [ObjectValues<T>, ...ObjectValues<T>[]] {
  return Object.values(obj) as [ObjectValues<T>, ...ObjectValues<T>[]];
}
