import { parseOrThrow } from '#shared/errors';
import { addressSchema } from '#shared/schemas';
import type { ObjectValues } from '#shared/types';
import { HOUR_MS } from '../config';
import { ForbiddenError } from '../entities/errors';
import { hasRole, ROLE } from '../entities/roles';
import {
  findMembership, findOpenCodeAttempts, findOpenCodeAttemptsFor, findPersonById, findPersonIdByEmail, insertLoginRelease, invalidateOpenCodes, platformAdminExists,
} from '../outbound';
import type { DbOrTx } from '../../../database';
import type { IdentityDeps } from './deps';

/** What a manager sees of a member's login. Never carries the address, a code or a counter. */
export const LOGIN_STATUS = {
  OK: 'ok',
  CODE_LOCKED: 'code_locked',
  RATE_LIMITED: 'rate_limited',
  MAIL_CAPPED: 'mail_capped',
} as const;
export type LoginStatus = ObjectValues<typeof LOGIN_STATUS>;

type ReleaseDeps = Pick<IdentityDeps, 'db' | 'clock' | 'limiter'>;
type StatusDeps = Pick<IdentityDeps, 'db' | 'clock' | 'limiter' | 'limits'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reset of the per-address counters. Runs after the commit of the log row. */
function resetAddressCounters(deps: Pick<IdentityDeps, 'limiter'>, address: string): void {
  for (const prefix of ['pause', 'hour', 'mail']) {
    deps.limiter.reset(`${prefix}:${address}`);
  }
}

/**
 * Manager or owner of the event and the target a member of it; resolves the target's address.
 * Every denial (not a manager, not a member, unknown or malformed person id) throws the same error.
 */
async function authorizeMemberAccess(
  db: DbOrTx,
  input: { actorId: string, eventId: string, personId: string },
): Promise<{ id: string, email: string }> {
  const denied = new ForbiddenError();
  if (!UUID.test(input.actorId) || !UUID.test(input.eventId) || !UUID.test(input.personId)) {
    throw denied;
  }
  const [actor, target, row] = await Promise.all([
    findMembership(db, input.eventId, input.actorId),
    findMembership(db, input.eventId, input.personId),
    findPersonById(db, input.personId),
  ]);
  if (!actor || !hasRole(actor, ROLE.MANAGER) || !target || !row) {
    throw denied;
  }
  return row;
}

/**
 * Makes the open codes of a member invalid and resets the pause, hourly and mail counters of the
 * address. Existing sessions stay. The log row and the code invalidation commit together; the
 * counters are reset after the commit, so a rolled-back release resets nothing.
 */
export async function releaseMemberLogin(
  deps: ReleaseDeps,
  input: { actorId: string, eventId: string, personId: string },
): Promise<void> {
  const address = await deps.db.transaction(async (tx) => {
    const target = await authorizeMemberAccess(tx, input);
    const now = deps.clock();
    await invalidateOpenCodes(tx, target.email, now);
    await insertLoginRelease(tx, { actorId: input.actorId, personId: target.id, releasedAt: now });
    return target.email;
  });
  resetAddressCounters(deps, address);
}

async function requirePlatformAdmin(tx: DbOrTx, actorId: string): Promise<void> {
  const actor = UUID.test(actorId) ? await findPersonById(tx, actorId) : null;
  if (!actor || !(await platformAdminExists(tx, actor.email))) {
    throw new ForbiddenError();
  }
}

/** Platform admin only. Any valid address, also one without a person row (for example an allowlisted one). */
export async function releaseAddressLogin(deps: ReleaseDeps, input: { actorId: string, address: string }): Promise<void> {
  const address = await deps.db.transaction(async (tx) => {
    await requirePlatformAdmin(tx, input.actorId);
    // Only admins get here, so an invalid address may say so (`ValidationError`).
    const normalized = parseOrThrow(addressSchema, input.address);
    const now = deps.clock();
    await invalidateOpenCodes(tx, normalized, now);
    await insertLoginRelease(tx, { actorId: input.actorId, personId: await findPersonIdByEmail(tx, normalized), releasedAt: now });
    return normalized;
  });
  resetAddressCounters(deps, address);
}

/** Platform admin only. Clears the per-IP counters (`ip:` and `verifyfail:`), which belong to a network. */
export async function releaseNetworks(deps: ReleaseDeps, input: { actorId: string }): Promise<void> {
  await deps.db.transaction(async (tx) => {
    await requirePlatformAdmin(tx, input.actorId);
    await insertLoginRelease(tx, { actorId: input.actorId, personId: null, releasedAt: deps.clock() });
  });
  deps.limiter.resetPrefix('ip:');
  deps.limiter.resetPrefix('verifyfail:');
}

function statusOf(deps: StatusDeps, address: string, attempts: number | null | undefined): LoginStatus {
  const { limiter, limits } = deps;
  if (attempts != null && attempts >= limits.maxAttempts) {
    return LOGIN_STATUS.CODE_LOCKED;
  }
  if (!limiter.peek(`hour:${address}`, { max: limits.requestsPerAddressPerHour, windowMs: HOUR_MS }).allowed) {
    return LOGIN_STATUS.RATE_LIMITED;
  }
  if (!limiter.peek(`mail:${address}`, { max: limits.mailsPerAddressPerHour, windowMs: HOUR_MS }).allowed) {
    return LOGIN_STATUS.MAIL_CAPPED;
  }
  return LOGIN_STATUS.OK;
}

/**
 * Same permission rule as `releaseMemberLogin`. Order: locked code, hourly limit, mail cap. The 60
 * second pause is a normal throttle and never reported.
 */
export async function getLoginStatus(
  deps: StatusDeps,
  input: { actorId: string, eventId: string, personId: string },
): Promise<LoginStatus> {
  const target = await authorizeMemberAccess(deps.db, input);
  return statusOf(deps, target.email, await findOpenCodeAttempts(deps.db, target.email, deps.clock()));
}

/**
 * The same status for many addresses with one query (open codes) plus the in-memory limiter. No permission
 * check: the caller has already checked that the actor is a manager of the event the addresses belong to.
 * Keys of the result are the given addresses.
 */
export async function getLoginStatuses(deps: StatusDeps, addresses: readonly string[]): Promise<Map<string, LoginStatus>> {
  const attempts = await findOpenCodeAttemptsFor(deps.db, addresses, deps.clock());
  return new Map(addresses.map(address => [address, statusOf(deps, address, attempts.get(address))]));
}
