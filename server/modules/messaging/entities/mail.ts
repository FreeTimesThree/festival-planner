import type { ObjectValues } from '#shared/types'

/** Describes the delivery, not the kind of mail; the caller decides. */
export const MAIL_PRIORITY = { IMMEDIATE: 'immediate', DEFERRABLE: 'deferrable' } as const
export type MailPriority = ObjectValues<typeof MAIL_PRIORITY>

export const MAIL_STATUS = { SENT: 'sent', DEFERRED: 'deferred', FAILED: 'failed' } as const
export type MailStatus = ObjectValues<typeof MAIL_STATUS>

export type MailMessage = { to: string, subject: string, text: string }

/** `reason` is a short code such as `transport_error`, never the address or the text. */
export type MailResult = { status: MailStatus, reason?: string }

export interface Mailer {
  send(message: MailMessage, options: { priority: MailPriority }): Promise<MailResult>
}
