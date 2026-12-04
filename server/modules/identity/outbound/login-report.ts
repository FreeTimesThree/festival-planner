import { desc, gte, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../database';
import { loginCode } from '../../../database/schema';

export interface LoginCodeActivity {
  address: string
  codesRequested: number
  maxAttempts: number
  lockedCodes: number
}

/**
 * Read-only: per address the codes created since `since`, the highest `attempts` and how many codes
 * reached `maxAttempts`. Only addresses with a locked code or at least `minCodes` codes are returned
 * (busiest first, at most `limit` rows).
 */
export async function queryLoginCodeActivity(
  tx: DbOrTx,
  params: { since: Date, maxAttempts: number, minCodes: number, limit: number },
): Promise<LoginCodeActivity[]> {
  const codes = sql<number>`count(*)::int`;
  const locked = sql<number>`(count(*) filter (where ${loginCode.attempts} >= ${params.maxAttempts}))::int`;
  const rows = await tx
    .select({
      address: loginCode.address,
      codesRequested: codes,
      maxAttempts: sql<number>`max(${loginCode.attempts})::int`,
      lockedCodes: locked,
    })
    .from(loginCode)
    .where(gte(loginCode.createdAt, params.since))
    .groupBy(loginCode.address)
    .having(sql`${locked} > 0 or ${codes} >= ${params.minCodes}`)
    .orderBy(desc(locked), desc(codes), loginCode.address)
    .limit(params.limit);
  return rows;
}
