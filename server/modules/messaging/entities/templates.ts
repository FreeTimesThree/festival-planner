import { DEFAULT_LOCALE, LOCALE, type Locale } from '#shared/domain/locale';
import { MEMBER_ROLE, type MemberRole } from '#shared/domain/member';
import type { ObjectValues } from '#shared/types';
import { TemplateError } from './errors';
import type { MailMessage } from './mail';

export type MailTemplate = { subject: string, text: string };

export const MAIL_TEMPLATE_KIND = { LOGIN_CODE: 'login_code', INVITATION: 'invitation' } as const;
export type MailTemplateKind = ObjectValues<typeof MAIL_TEMPLATE_KIND>;

/** Kinds a manager may override per event (the invitation stays fixed text). */
export const EDITABLE_KINDS: readonly MailTemplateKind[] = [];

const MARKER = /\{\{\s*(\w+)\s*\}\}/g;

function fill(source: string, vars: Record<string, string>): string {
  return source.replace(MARKER, (_m, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      throw new TemplateError(name);
    }
    return value;
  });
}

/** Replaces every `{{placeholder}}`; a missing value throws, an unused variable is ignored. Plain text, no escaping. */
export function renderTemplate(template: MailTemplate, vars: Record<string, string>): Pick<MailMessage, 'subject' | 'text'> {
  return { subject: fill(template.subject, vars), text: fill(template.text, vars) };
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
  [MAIL_TEMPLATE_KIND.INVITATION]: {
    [LOCALE.DE]: {
      subject: 'Einladung: {{eventName}}',
      text: [
        'Hallo,',
        '',
        'du wurdest zu "{{eventName}}" eingeladen ({{startDate}} bis {{endDate}}), als {{role}}.',
        '',
        'Hier geht es zur Anmeldung:',
        '{{link}}',
        '',
        'Die Anmeldung funktioniert mit einem Code, den wir dir per Mail schicken. Auf dem iPhone funktionieren Push-Benachrichtigungen nur, wenn du die Web-App zum Home-Bildschirm hinzugefügt hast.',
        '',
      ].join('\n'),
    },
    [LOCALE.EN]: {
      subject: 'Invitation: {{eventName}}',
      text: [
        'Hello,',
        '',
        'you have been invited to "{{eventName}}" ({{startDate}} to {{endDate}}) as {{role}}.',
        '',
        'Sign in here:',
        '{{link}}',
        '',
        'Sign-in works with a code we send you by mail. On iPhone, push notifications only work if you added the web app to your home screen.',
        '',
      ].join('\n'),
    },
  },
};

/** Role wording inside the invitation sentence. */
const ROLE_WORDS: Record<Locale, Record<MemberRole, string>> = {
  [LOCALE.DE]: { [MEMBER_ROLE.HELPER]: 'Helfer:in', [MEMBER_ROLE.MANAGER]: 'Manager:in' },
  [LOCALE.EN]: { [MEMBER_ROLE.HELPER]: 'helper', [MEMBER_ROLE.MANAGER]: 'manager' },
};

/** The override counts only for kinds in `editable`; everything else uses the default. */
export function resolveTemplate(
  kind: MailTemplateKind,
  locale: Locale,
  override?: MailTemplate,
  editable: readonly MailTemplateKind[] = EDITABLE_KINDS,
): MailTemplate {
  if (override && editable.includes(kind)) {
    return override;
  }
  const byLocale = DEFAULT_TEMPLATES[kind];
  // `hasOwn`: a value like 'toString' must not reach the prototype; unknown locales get the default.
  return Object.hasOwn(byLocale, locale) ? byLocale[locale] : byLocale[DEFAULT_LOCALE];
}

export function buildLoginCodeMail(input: {
  to: string
  code: string
  baseUrl: string
  locale: Locale
  validMinutes: number
}): MailMessage {
  const base = input.baseUrl.replace(/\/+$/, '');
  const link = `${base}/login#address=${encodeURIComponent(input.to)}&code=${input.code.replace(/-/g, '')}`;
  const rendered = renderTemplate(resolveTemplate(MAIL_TEMPLATE_KIND.LOGIN_CODE, input.locale), {
    code: input.code,
    minutes: String(input.validMinutes),
    link,
  });
  return { to: input.to, ...rendered };
}

/** Dates arrive already formatted by the caller (event zone); the link carries the address but never a code. */
export function buildInvitationMail(input: {
  to: string
  eventName: string
  startDate: string
  endDate: string
  role: MemberRole
  baseUrl: string
  locale: Locale
}): MailMessage {
  const base = input.baseUrl.replace(/\/+$/, '');
  const link = `${base}/login#address=${encodeURIComponent(input.to)}`;
  const words = Object.hasOwn(ROLE_WORDS, input.locale) ? ROLE_WORDS[input.locale] : ROLE_WORDS[DEFAULT_LOCALE];
  const rendered = renderTemplate(resolveTemplate(MAIL_TEMPLATE_KIND.INVITATION, input.locale), {
    eventName: input.eventName,
    startDate: input.startDate,
    endDate: input.endDate,
    role: words[input.role],
    link,
  });
  return { to: input.to, ...rendered };
}
