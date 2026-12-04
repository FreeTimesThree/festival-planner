import { MAIL_STATUS, type Mailer } from '../entities';

/** Dev only: prints the whole message to stdout. */
export function createConsoleMailer(): Mailer {
  return {
    async send(message, { priority }) {
      try {
        process.stdout.write(`--- mail (${priority}) ---\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n--- end ---\n`);
        return { status: MAIL_STATUS.SENT };
      }
      catch {
        return { status: MAIL_STATUS.FAILED, reason: 'transport_error' };
      }
    },
  };
}
