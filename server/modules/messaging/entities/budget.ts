import { MAIL_PRIORITY, type MailPriority } from './mail';

/** Send budget of one provider; a missing window means no limit for it. */
export type MailBudget = { perSecond?: number, perHour?: number, perDay?: number };

export const BUDGET_WINDOW_MS = { SECOND: 1_000, HOUR: 3_600_000, DAY: 86_400_000 } as const;

/** How many attempts a priority may count in one window. */
export type WindowLimit = { windowMs: number, limit: number };

/**
 * The windows that apply to a send of the given priority. `DEFERRABLE` loses the code reserve
 * (`reservePercent` of the hourly budget, rounded down so a deferrable share always stays).
 */
export function windowLimits(budget: MailBudget, priority: MailPriority, reservePercent: number): WindowLimit[] {
  const limits: WindowLimit[] = [];
  if (budget.perSecond !== undefined) {
    limits.push({ windowMs: BUDGET_WINDOW_MS.SECOND, limit: budget.perSecond });
  }
  if (budget.perHour !== undefined) {
    const reserve = priority === MAIL_PRIORITY.IMMEDIATE ? 0 : Math.floor(budget.perHour * reservePercent / 100);
    limits.push({ windowMs: BUDGET_WINDOW_MS.HOUR, limit: budget.perHour - reserve });
  }
  if (budget.perDay !== undefined) {
    limits.push({ windowMs: BUDGET_WINDOW_MS.DAY, limit: budget.perDay });
  }
  return limits;
}

/** Start of a window ending at `now`: rows with `attempted_at > windowStart` count. */
export function windowStart(now: Date, windowMs: number): Date {
  return new Date(now.getTime() - windowMs);
}

/** Windows whose count has reached the limit. */
export function exhaustedWindows(limits: WindowLimit[], counts: number[]): { limit: WindowLimit, count: number }[] {
  return limits.flatMap((limit, i) => (counts[i]! >= limit.limit ? [{ limit, count: counts[i]! }] : []));
}

/**
 * Index (oldest first) of the counted row that has to leave the window before one more send fits:
 * with `count` rows and `limit` allowed, `count - limit + 1` rows must expire.
 */
export function blockingRowOffset(count: number, limit: number): number {
  return count - limit;
}

/** The earlier of two optional times. */
export function earliest(a: Date | undefined, b: Date | undefined): Date | undefined {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return a.getTime() <= b.getTime() ? a : b;
}
