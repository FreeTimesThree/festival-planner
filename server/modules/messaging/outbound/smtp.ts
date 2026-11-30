import nodemailer from 'nodemailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'
import { MAIL_STATUS, type Mailer } from '../entities'

/** Transport options: `smtp://` must upgrade with STARTTLS (never fall back to plain text); timeouts keep a stuck server from hanging logins. */
export function smtpTransportOptions(url: string): SMTPTransport.Options {
  return {
    url,
    ...(url.startsWith('smtp://') ? { requireTLS: true } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }
}

export type SmtpTransport = { sendMail(options: { from: string, to: string, subject: string, text: string }): Promise<unknown> }

/** SMTP via nodemailer; pass `transport` to inject one (tests use nodemailer's JSON transport). */
export function createSmtpMailer(options: { url: string, from: string, transport?: SmtpTransport }): Mailer {
  const transport = options.transport ?? nodemailer.createTransport(smtpTransportOptions(options.url))
  return {
    async send(message, { from }) {
      try {
        await transport.sendMail({ from: from ?? options.from, to: message.to, subject: message.subject, text: message.text })
        return { status: MAIL_STATUS.SENT }
      }
      catch {
        return { status: MAIL_STATUS.FAILED, reason: 'transport_error' }
      }
    },
  }
}
