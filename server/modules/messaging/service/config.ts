import { MailConfigError } from '../entities'

export const MAIL_TRANSPORT = { FILE: 'file', CONSOLE: 'console', SMTP: 'smtp' } as const
export type MailTransportKind = (typeof MAIL_TRANSPORT)[keyof typeof MAIL_TRANSPORT]

export type MailConfig = {
  transport: MailTransportKind
  fileDir: string
  smtpUrl?: string
  from?: string
  nodeEnv: string
}

export const DEFAULT_MAIL_FILE_DIR = '.data/mails'

export function readMailConfig(env: Record<string, string | undefined>): MailConfig {
  const transport = env.MAIL_TRANSPORT?.trim()
  if (!transport) throw new MailConfigError('MAIL_TRANSPORT is not set')
  if (!(Object.values(MAIL_TRANSPORT) as string[]).includes(transport)) {
    throw new MailConfigError(`Unknown MAIL_TRANSPORT: ${transport}`)
  }
  const smtpUrl = env.SMTP_URL?.trim() || undefined
  const from = env.MAIL_FROM?.trim() || undefined
  if (transport === MAIL_TRANSPORT.SMTP) {
    if (!smtpUrl) throw new MailConfigError('SMTP_URL is required for MAIL_TRANSPORT=smtp')
    if (!from) throw new MailConfigError('MAIL_FROM is required for MAIL_TRANSPORT=smtp')
  }
  return {
    transport: transport as MailTransportKind,
    fileDir: env.MAIL_FILE_DIR?.trim() || DEFAULT_MAIL_FILE_DIR,
    smtpUrl,
    from,
    // Fails closed: without NODE_ENV the app counts as production.
    nodeEnv: env.NODE_ENV?.trim() || 'production',
  }
}
