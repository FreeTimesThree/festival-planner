export class TemplateError extends Error {
  readonly code = 'template_error'

  /** Names the placeholder only, never values. */
  constructor(readonly placeholder: string) {
    super(`Template placeholder without value: ${placeholder}`)
    this.name = 'TemplateError'
  }
}

export class MailConfigError extends Error {
  readonly code = 'mail_config_error'

  constructor(message: string) {
    super(message)
    this.name = 'MailConfigError'
  }
}
