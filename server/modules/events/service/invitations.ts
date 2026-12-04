// Invitation mails of an event: queued in the transaction of the change that makes a person invitable
// (add as member in an ongoing event, opening the event, resend). Nothing is sent here; the mail worker
// sends later and reports back through `recordInvitationResult`.
import type { Database, DbOrTx, Tx } from '../../../database';
import { buildInvitationMail, enqueueMail, MAIL_OUTBOX_KIND } from '#modules/messaging';
import type { OutboxOutcome } from '#modules/messaging';
import { INVITATION_STATE } from '#shared/domain/invitation-state';
import { isLocale, type Locale } from '#shared/domain/locale';
import { MEMBER_ROLE } from '#shared/domain';
import { formatDate } from '#shared/time';
import { assertEventWritable, loadEventForUpdate } from '../event';
import type { Event } from '../event';
import {
  InvitationNotAllowedError, InvitationRateLimitedError, invitesAreSent, resendBlockedUntil,
} from '../entities/invitations';
import { OwnerProtectedError } from '../entities/members';
import {
  insertInvitations, linkOutbox, selectInvitedAt, selectMemberAsCandidate, selectUninvited, setStateByOutbox, upsertInvitationQueued,
} from '../outbound/invitations';
import type { InviteCandidate } from '../outbound/invitations';
import { requireMember } from './require-member';

/** What the invitation mails need besides the database; both come from the composition root. */
export interface InvitationDeps {
  db: Database
  /** Public address of the app, for the sign-in link. */
  baseUrl: string
  clock: () => Date
}

function mailFor(deps: Pick<InvitationDeps, 'baseUrl'>, event: Event, candidate: InviteCandidate) {
  const locale: Locale = isLocale(candidate.locale) ? candidate.locale : event.defaultLocale;
  return buildInvitationMail({
    to: candidate.address,
    eventName: event.name,
    startDate: formatDate(event.startsAt, event.timezone, locale),
    // an end at exactly midnight belongs to the day before
    endDate: formatDate(new Date(event.endsAt.getTime() - 1), event.timezone, locale),
    role: candidate.isManager ? MEMBER_ROLE.MANAGER : MEMBER_ROLE.HELPER,
    baseUrl: deps.baseUrl,
    locale,
  });
}

async function enqueueFor(tx: DbOrTx, deps: Pick<InvitationDeps, 'baseUrl'>, event: Event, candidate: InviteCandidate): Promise<void> {
  const outboxId = await enqueueMail(tx, {
    kind: MAIL_OUTBOX_KIND.INVITATION,
    ...mailFor(deps, event, candidate),
    eventId: event.id,
    personId: candidate.personId,
  });
  await linkOutbox(tx, event.id, candidate.personId, outboxId);
}

/**
 * Queues one invitation for every non-owner member (or the given ones) who has none yet, in the caller's
 * transaction. Does nothing unless the event is `ongoing`. Returns how many were queued.
 */
export async function queueInvitations(
  tx: DbOrTx,
  deps: Pick<InvitationDeps, 'baseUrl' | 'clock'>,
  event: Event,
  personIds?: readonly string[],
): Promise<number> {
  if (!invitesAreSent(event.status)) {
    return 0;
  }
  const candidates = await selectUninvited(tx, event.id, personIds);
  const created = new Set(await insertInvitations(tx, event.id, candidates.map(c => c.personId), deps.clock()));
  for (const candidate of candidates.filter(c => created.has(c.personId))) {
    await enqueueFor(tx, deps, event, candidate);
  }
  return created.size;
}

/**
 * Manager action: sends the invitation to a member again (new outbox row, invitation `queued` again).
 * Refused for `concept` (`InvitationNotAllowedError`), archived events, non-members and the owner, and
 * more than once per person per minute (`InvitationRateLimitedError`, carries the retry time).
 */
export async function resendInvitation(
  deps: InvitationDeps,
  input: { eventId: string, personId: string },
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const event = await loadEventForUpdate(tx, input.eventId);
    assertEventWritable(event);
    if (!invitesAreSent(event.status)) {
      throw new InvitationNotAllowedError();
    }
    const flags = await requireMember(tx, event.id, input.personId);
    if (flags.isOwner) {
      throw new OwnerProtectedError();
    }
    const now = deps.clock();
    const until = resendBlockedUntil(await selectInvitedAt(tx, event.id, input.personId), now);
    if (until) {
      throw new InvitationRateLimitedError(until);
    }
    await upsertInvitationQueued(tx, event.id, input.personId, now);
    const candidate = await selectMemberAsCandidate(tx, event.id, input.personId);
    await enqueueFor(tx, deps, event, candidate);
  });
}

/** Worker hook: the final outcome of the invitation mail sets `sent` or `failed`; unknown outbox ids change nothing. */
export async function recordInvitationResult(tx: Tx, outboxId: string, outcome: OutboxOutcome): Promise<void> {
  await setStateByOutbox(tx, outboxId, outcome.status === 'sent' ? INVITATION_STATE.SENT : INVITATION_STATE.FAILED);
}
