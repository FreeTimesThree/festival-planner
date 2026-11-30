// Public entry point of the messaging module: other modules import only from here.
export {
  MAIL_PRIORITY, MAIL_STATUS, MAIL_TEMPLATE_KIND, TemplateError, MailConfigError,
  renderTemplate, resolveTemplate, buildLoginCodeMail,
} from './entities'
export type {
  MailPriority, MailStatus, MailMessage, MailResult, Mailer, MailTemplate, MailTemplateKind,
} from './entities'
export { loadMailConfig, parseMailConfig, readMailConfig } from './service/config'
export type { MailConfig } from './service/config'
export { createMailer } from './service/create-mailer'
