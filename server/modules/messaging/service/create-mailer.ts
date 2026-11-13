import { MailConfigError, type Mailer } from '../entities'
import { createConsoleMailer } from '../outbound/console'
import { createFileMailer } from '../outbound/file'
import { createSmtpMailer, type SmtpTransport } from '../outbound/smtp'
import { MAIL_TRANSPORT, type MailConfig } from './config'

export function createMailer(config: MailConfig, extras: { smtpTransport?: SmtpTransport } = {}): Mailer {
  if (config.transport !== MAIL_TRANSPORT.SMTP && config.nodeEnv === 'production') {
    throw new MailConfigError(`MAIL_TRANSPORT=${config.transport} is not allowed in production`)
  }
  switch (config.transport) {
    case MAIL_TRANSPORT.FILE:
      return createFileMailer(config.fileDir)
    case MAIL_TRANSPORT.CONSOLE:
      return createConsoleMailer()
    case MAIL_TRANSPORT.SMTP:
      if (!config.smtpUrl || !config.from) throw new MailConfigError('SMTP_URL and MAIL_FROM are required for smtp')
      return createSmtpMailer({ url: config.smtpUrl, from: config.from, transport: extras.smtpTransport })
    default:
      throw new MailConfigError('Unknown mail transport')
  }
}
