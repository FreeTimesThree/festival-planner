import type { ObjectValues } from '#shared/types';

export const MAIL_OUTBOX_STATUS = { QUEUED: 'queued', SENDING: 'sending', SENT: 'sent', FAILED: 'failed' } as const;
export type MailOutboxStatus = ObjectValues<typeof MAIL_OUTBOX_STATUS>;
