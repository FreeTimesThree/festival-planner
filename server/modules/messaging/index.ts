// Public entry point of the messaging module: other modules import only from here.
export {
  MAIL_PRIORITY, MAIL_STATUS, MAIL_SENDER, MAIL_FAILURE_REASON, MAIL_TEMPLATE_KIND, TemplateError, MailConfigError,
  renderTemplate, resolveTemplate, buildLoginCodeMail, buildInvitationMail,
} from './entities';
export type {
  MailPriority, MailStatus, MailMessage, MailResult, Mailer, MailSendOptions, MailSender, MailFailureReason, MailBudget, MailTemplate, MailTemplateKind,
} from './entities';
export { loadMailConfig, parseMailConfig, readMailConfig } from './service/config';
export type { MailConfig } from './service/config';
export { createMailer } from './service/create-mailer';
export {
  createMailRouter, createMailRouterFromConfig, createProviderMailer, purgeMailSend, countLoginMailsSince, MAIL_SEND_RETENTION_MS,
} from './service/router';
export type { MailRouter, MailRouterDeps, RouterProvider } from './service/router';
export { MAIL_OUTBOX_KIND, senderForKind, nextStepAfterFailure } from './entities';
export type { OutboxOutcome, FailureStep } from './entities';
export { enqueueMail, runQueueOnce, purgeOutbox } from './service/outbox';
export type { EnqueueMail, RunQueueDeps, OutboxResultHook } from './service/outbox';
export { OUTBOX_CONFIG } from './service/outbox-config';
export type { MailOutboxRow } from './outbound/mail-outbox';
export { startMailWorker, DEFAULT_WORKER_POLL_MS, DEFAULT_WORKER_BATCH_SIZE, RETENTION_INTERVAL_MS } from './service/worker';
export type { MailWorker, MailWorkerDeps } from './service/worker';
