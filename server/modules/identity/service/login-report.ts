import { queryLoginCodeActivity } from '../outbound';
import type { IdentityDeps } from './deps';

const HOUR_MS = 60 * 60_000;
const DEFAULT_HOURS = 24;
/** Addresses with at least this many codes in the window count as busy. */
export const BUSY_CODES = 4;
const MAX_ROWS = 50;
/** Rows fetched before the two lists are cut to `MAX_ROWS` each. */
const QUERY_LIMIT = 1000;

export interface LoginAbuseReport {
  since: Date
  lockedAddresses: { address: string, lockedCodes: number, codesRequested: number }[]
  busyAddresses: { address: string, codesRequested: number }[]
}

/**
 * Read-only report from `login_code` for platform admins (terminal only, it contains addresses).
 * The window is capped at the retention of the codes: older rows are purged anyway.
 */
export async function loginAbuseReport(
  deps: Pick<IdentityDeps, 'db' | 'clock' | 'limits'>,
  options: { hours?: number } = {},
): Promise<LoginAbuseReport> {
  const maxHours = Math.max(1, Math.floor(deps.limits.codeRetentionMs / HOUR_MS));
  const hours = Math.min(options.hours ?? DEFAULT_HOURS, maxHours);
  const since = new Date(deps.clock().getTime() - hours * HOUR_MS);
  const rows = await queryLoginCodeActivity(deps.db, {
    since,
    maxAttempts: deps.limits.maxAttempts,
    minCodes: BUSY_CODES,
    limit: QUERY_LIMIT,
  });
  const lockedAddresses = rows
    .filter(r => r.lockedCodes > 0)
    .sort((a, b) => b.lockedCodes - a.lockedCodes || b.codesRequested - a.codesRequested || a.address.localeCompare(b.address))
    .slice(0, MAX_ROWS)
    .map(r => ({ address: r.address, lockedCodes: r.lockedCodes, codesRequested: r.codesRequested }));
  const busyAddresses = rows
    .filter(r => r.codesRequested >= BUSY_CODES)
    .sort((a, b) => b.codesRequested - a.codesRequested || a.address.localeCompare(b.address))
    .slice(0, MAX_ROWS)
    .map(r => ({ address: r.address, codesRequested: r.codesRequested }));
  return { since, lockedAddresses, busyAddresses };
}
