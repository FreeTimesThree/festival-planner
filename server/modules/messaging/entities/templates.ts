import { DEFAULT_LOCALE, LOCALE, type Locale } from '#shared/domain/locale'
import type { ObjectValues } from '#shared/types'
import { TemplateError } from './errors'
import type { MailMessage } from './mail'

export type MailTemplate = { subject: string, text: string }

export const MAIL_TEMPLATE_KIND = { LOGIN_CODE: 'login_code' } as const
export type MailTemplateKind = ObjectValues<typeof MAIL_TEMPLATE_KIND>

/** Kinds a manager may override per event (invitation kinds come in step 3). */
export const EDITABLE_KINDS: readonly MailTemplateKind[] = []

const MARKER = /\{\{\s*(\w+)\s*\}\}/g

function fill(source: string, vars: Record<string, string>): string {
  return source.replace(MARKER, (_m, name: string) => {
    const value = vars[name]
    if (value === undefined) {
      throw new TemplateError(name)
    }
    return value
  })
}

/** Replaces every `{{placeholder}}`; a missing value throws, an unused variable is ignored. Plain text, no escaping. */
export function renderTemplate(template: MailTemplate, vars: Record<string, string>): Pick<MailMessage, 'subject' | 'text'> {
  return { subject: fill(template.subject, vars), text: fill(template.text, vars) }
}

export const DEFAULT_TEMPLATES: Record<MailTemplateKind, Record<Locale, MailTemplate>> = {
  [MAIL_TEMPLATE_KIND.LOGIN_CODE]: {
    [LOCALE.DE]: {
      subject: 'Dein Anmeldecode',
      text: [
        'Hallo,',
        '',
        'dein Anmeldecode lautet: {{code}}',
        '',
        'Er ist {{minutes}} Minuten gültig. Du kannst dich auch direkt mit diesem Link anmelden:',
        '{{link}}',
        '',
        'Wenn du dich nicht angemeldet hast, kannst du diese Mail ignorieren.',
        '',
      ].join('\n'),
    },
    [LOCALE.EN]: {
      subject: 'Your sign-in code',
      text: [
        'Hello,',
        '',
        'your sign-in code is: {{code}}',
        '',
        'It is valid for {{minutes}} minutes. You can also sign in directly with this link:',
        '{{link}}',
        '',
        'If you did not try to sign in, you can ignore this mail.',
        '',
      ].join('\n'),
    },
  },
}

/** The override counts only for kinds in `editable`; everything else uses the default. */
export function resolveTemplate(
  kind: MailTemplateKind,
  locale: Locale,
  override?: MailTemplate,
  editable: readonly MailTemplateKind[] = EDITABLE_KINDS,
): MailTemplate {
  if (override && editable.includes(kind)) {
    return override
  }
  const byLocale = DEFAULT_TEMPLATES[kind]
  // `hasOwn`: a value like 'toString' must not reach the prototype; unknown locales get the default.
  return Object.hasOwn(byLocale, locale) ? byLocale[locale] : byLocale[DEFAULT_LOCALE]
}

export function buildLoginCodeMail(input: {
  to: string
  code: string
  baseUrl: string
  locale: Locale
  validMinutes: number
}): MailMessage {
  const base = input.baseUrl.replace(/\/+$/, '')
  const link = `${base}/login#address=${encodeURIComponent(input.to)}&code=${input.code.replace(/-/g, '')}`
  const rendered = renderTemplate(resolveTemplate(MAIL_TEMPLATE_KIND.LOGIN_CODE, input.locale), {
    code: input.code,
    minutes: String(input.validMinutes),
    link,
  })
  return { to: input.to, ...rendered }
}
