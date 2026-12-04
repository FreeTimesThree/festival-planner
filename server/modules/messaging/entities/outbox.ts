import { MAIL_SENDER, type MailSender } from './mail';

/** Kinds of queued mails; the kind picks the sender address. */
export const MAIL_OUTBOX_KIND = { INVITATION: 'invitation' } as const;

/** Invitations go out with the invitation sender, everything else with the login-code sender. */
export function senderForKind(kind: string): MailSender {
  return kind === MAIL_OUTBOX_KIND.INVITATION ? MAIL_SENDER.INVITATIONS : MAIL_SENDER.CODES;
}

/** What happens to a row after a failed send; `attempts` is the count including this failure. */
export type FailureStep = { final: true } | { final: false, retryAt: Date };

export function nextStepAfterFailure(attempts: number, now: Date, limit: number, backoffMs: readonly number[]): FailureStep {
  if (attempts >= limit) {
    return { final: true };
  }
  const delay = backoffMs[Math.min(attempts, backoffMs.length) - 1] ?? backoffMs[backoffMs.length - 1] ?? 0;
  return { final: false, retryAt: new Date(now.getTime() + delay) };
}

/** Final result of a row, handed to the `onResult` hook. */
export type OutboxOutcome = { status: 'sent', provider: string } | { status: 'failed', error: string };
