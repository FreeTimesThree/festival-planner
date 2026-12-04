// Event and shift times must lie in this range. A typo such as the year 0227 is refused instead of stored:
// such a value cannot be read back as a valid date and made the create request fail after the insert.
// Plain TypeScript (no Zod), so the client forms can use it too.
export const MIN_INSTANT_MS = Date.UTC(2000, 0, 1);
// 2101-01-01 00:00 UTC lets an end of "24:00" on the last day of 2100 pass.
export const MAX_INSTANT_MS = Date.UTC(2101, 0, 1);

export function isInstantInRange(instant: Date): boolean {
  const ms = instant.getTime();
  return ms >= MIN_INSTANT_MS && ms <= MAX_INSTANT_MS;
}
