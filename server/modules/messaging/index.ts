// Public entry point of the messaging module: other modules import only from here.
export {
  MAIL_PRIORITY, MAIL_STATUS, MAIL_SENDER, MAIL_FAILURE_REASON, MAIL_TEMPLATE_KIND, TemplateError, MailConfigError,
  renderTemplate, resolveTemplate, buildLoginCodeMail,
} from './entities'
export type {
  MailPriority, MailStatus, MailMessage, MailResult, Mailer, MailSendOptions, MailSender, MailFailureReason, MailBudget, MailTemplate, MailTemplateKind,
} from './entities'
export { loadMailConfig, parseMailConfig, readMailConfig } from './service/config'
export type { MailConfig } from './service/config'
export { createMailer } from './service/create-mailer'
export {
  createMailRouter, createMailRouterFromConfig, createProviderMailer, purgeMailSend, MAIL_SEND_RETENTION_MS,
} from './service/router'
export type { MailRouter, MailRouterDeps, RouterProvider } from './service/router'
