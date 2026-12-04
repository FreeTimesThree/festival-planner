import type { ObjectValues } from '#shared/types';

export const MAIL_SEND_OUTCOME = { RESERVED: 'reserved', SENT: 'sent', FAILED: 'failed' } as const;
export type MailSendOutcome = ObjectValues<typeof MAIL_SEND_OUTCOME>;
