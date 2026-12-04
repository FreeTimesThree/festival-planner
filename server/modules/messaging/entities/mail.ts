import type { ObjectValues } from '#shared/types';

/** Describes the delivery, not the kind of mail; the caller decides. */
export const MAIL_PRIORITY = { IMMEDIATE: 'immediate', DEFERRABLE: 'deferrable' } as const;
export type MailPriority = ObjectValues<typeof MAIL_PRIORITY>;

export const MAIL_STATUS = { SENT: 'sent', DEFERRED: 'deferred', FAILED: 'failed' } as const;
export type MailStatus = ObjectValues<typeof MAIL_STATUS>;

export type MailMessage = { to: string, subject: string, text: string };

/** Which configured sender address a mail goes out with; login codes and invitations keep separate reputations. */
export const MAIL_SENDER = { CODES: 'codes', INVITATIONS: 'invitations' } as const;
export type MailSender = ObjectValues<typeof MAIL_SENDER>;

/** Fixed `reason` codes of a failed or deferred send. */
export const MAIL_FAILURE_REASON = {
  TRANSPORT_ERROR: 'transport_error',
  NO_BUDGET: 'no_budget',
  NO_PROVIDER: 'no_provider',
} as const;
export type MailFailureReason = ObjectValues<typeof MAIL_FAILURE_REASON>;

export type MailSendOptions = {
  priority: MailPriority
  /** Sender kind chosen by the router per provider; defaults to `codes`. */
  sender?: MailSender
  /** Concrete sender address for an adapter; the router sets it, adapters fall back to their own default. */
  from?: string
};

/**
 * `reason` is a short code such as `transport_error`, never the address or the text.
 * `retryAt` comes with `DEFERRED` (earliest time a provider has budget); `provider` names the one that sent.
 */
export type MailResult = { status: MailStatus, reason?: string, retryAt?: Date, provider?: string };

export interface Mailer {
  send(message: MailMessage, options: MailSendOptions): Promise<MailResult>
}
