import { ERROR_CODE } from '#shared/domain';

export class TemplateError extends Error {
  readonly code = ERROR_CODE.TEMPLATE_ERROR;

  /** Names the placeholder only, never values. */
  constructor(readonly placeholder: string) {
    super(`Template placeholder without value: ${placeholder}`);
    this.name = 'TemplateError';
  }
}

export class MailConfigError extends Error {
  readonly code = ERROR_CODE.MAIL_CONFIG_ERROR;

  constructor(message: string) {
    super(message);
    this.name = 'MailConfigError';
  }
}
