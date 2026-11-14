import { mkdtemp, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCALE } from '#shared/domain/locale'
import { objectValues } from '#shared/types'
import {
  MAIL_PRIORITY, MAIL_STATUS, MAIL_TEMPLATE_KIND, MailConfigError, TemplateError,
  buildLoginCodeMail, createMailer, readMailConfig, renderTemplate, resolveTemplate,
} from '#modules/messaging'
import { DEFAULT_TEMPLATES } from '#modules/messaging/entities/templates'
import { createFileMailer } from '#modules/messaging/outbound/file'
import { createSmtpMailer } from '#modules/messaging/outbound/smtp'
import { latestMailTo, readMails } from '../../helpers/mail'

const tmp = () => mkdtemp(join(tmpdir(), 'mail-test-'))
const msg = { to: 'a@example.org', subject: 'S', text: 'T' }
const imm = { priority: MAIL_PRIORITY.IMMEDIATE }

afterEach(() => vi.restoreAllMocks())

describe('renderTemplate', () => {
  it('replaces all markers including repeated ones', () => {
    expect(renderTemplate({ subject: '{{a}}', text: '{{a}}-{{b}}-{{a}}' }, { a: '1', b: '2' })).toEqual({ subject: '1', text: '1-2-1' })
  })
  it('throws naming the placeholder, not the values', () => {
    try {
      renderTemplate({ subject: 's', text: '{{a}} {{missing}}' }, { a: 'secret-value' })
      expect.unreachable()
    }
    catch (e) {
      expect(e).toBeInstanceOf(TemplateError)
      expect((e as TemplateError).code).toBe('template_error')
      expect((e as Error).message).toContain('missing')
      expect((e as Error).message).not.toContain('secret-value')
    }
  })
  it('ignores extra variables and leaves plain text unchanged', () => {
    expect(renderTemplate({ subject: 'x', text: 'plain <b>' }, { unused: 'u' })).toEqual({ subject: 'x', text: 'plain <b>' })
  })
  it('does not produce HTML', () => {
    const out = renderTemplate({ subject: 's', text: '{{a}}' }, { a: 'a & b' })
    expect(out.text).toBe('a & b')
  })
})

describe('templates', () => {
  it('has every kind for every locale', () => {
    for (const kind of objectValues(MAIL_TEMPLATE_KIND)) {
      for (const locale of objectValues(LOCALE)) {
        const t = DEFAULT_TEMPLATES[kind][locale]
        expect(t.subject.length).toBeGreaterThan(0)
        expect(t.text.length).toBeGreaterThan(0)
      }
    }
  })
  it('German is informal, English is English', () => {
    const de = DEFAULT_TEMPLATES[MAIL_TEMPLATE_KIND.LOGIN_CODE][LOCALE.DE].text
    expect(de).toMatch(/\bdein\b/)
    expect(de).not.toMatch(/\bIhr\b|\bSie\b/)
    expect(DEFAULT_TEMPLATES[MAIL_TEMPLATE_KIND.LOGIN_CODE][LOCALE.EN].text).toContain('your sign-in code')
  })
  it('ignores the override for LOGIN_CODE, honors it for editable kinds', () => {
    const o = { subject: 'o', text: 'o' }
    expect(resolveTemplate(MAIL_TEMPLATE_KIND.LOGIN_CODE, LOCALE.DE, o)).toBe(DEFAULT_TEMPLATES.login_code.de)
    expect(resolveTemplate(MAIL_TEMPLATE_KIND.LOGIN_CODE, LOCALE.DE, o, [MAIL_TEMPLATE_KIND.LOGIN_CODE])).toBe(o)
  })
})

describe('resolveTemplate with unknown locales', () => {
  it('falls back to the default template instead of throwing or reaching the prototype', () => {
    const fallback = DEFAULT_TEMPLATES.login_code[LOCALE.DE]
    for (const locale of ['fr', 'toString', '__proto__', 'constructor', '']) {
      expect(resolveTemplate(MAIL_TEMPLATE_KIND.LOGIN_CODE, locale as 'de')).toBe(fallback)
    }
  })
})

describe('buildLoginCodeMail', () => {
  const base = { to: 'a+b@example.org', code: 'ABCD-2345', baseUrl: 'https://app.example.org', validMinutes: 15 }
  it('contains code, minutes and fragment link', () => {
    const m = buildLoginCodeMail({ ...base, locale: LOCALE.DE })
    expect(m.to).toBe(base.to)
    expect(m.text).toContain('ABCD-2345')
    expect(m.text).toContain('15')
    expect(m.text).toContain('https://app.example.org/login#address=a%2Bb%40example.org&code=ABCD2345')
    expect(m.text).not.toContain('?')
    expect(m.text).not.toMatch(/<[a-z]/i)
    expect(m.subject).toBe('Dein Anmeldecode')
  })
  it('handles trailing slash in base URL', () => {
    const m = buildLoginCodeMail({ ...base, baseUrl: 'https://app.example.org/', locale: LOCALE.EN })
    expect(m.text).toContain('https://app.example.org/login#')
    expect(m.text).not.toContain('//login')
  })
  it('de and en differ', () => {
    const de = buildLoginCodeMail({ ...base, locale: LOCALE.DE })
    const en = buildLoginCodeMail({ ...base, locale: LOCALE.EN })
    expect(en.subject).toBe('Your sign-in code')
    expect(de.subject).not.toBe(en.subject)
    expect(de.text).not.toBe(en.text)
  })
})

describe('file adapter', () => {
  it('writes readable files in time order and creates the directory', async () => {
    const dir = join(await tmp(), 'nested', 'mails')
    const mailer = createFileMailer(dir)
    expect(await mailer.send({ ...msg, subject: 'one' }, imm)).toEqual({ status: MAIL_STATUS.SENT })
    await mailer.send({ ...msg, subject: 'two' }, { priority: MAIL_PRIORITY.DEFERRABLE })
    await mailer.send({ ...msg, to: 'b@example.org', subject: 'three' }, imm)
    expect(await readdir(dir)).toHaveLength(3)
    const mails = await readMails(dir)
    expect(mails.map(m => m.subject)).toEqual(['one', 'two', 'three'])
    expect(mails[1]).toMatchObject({ to: 'a@example.org', text: 'T', priority: 'deferrable' })
    expect(typeof mails[0]!.at).toBe('string')
    expect((await latestMailTo(dir, 'a@example.org'))?.subject).toBe('two')
    expect(await latestMailTo(dir, 'none@example.org')).toBeUndefined()
  })
  it.skipIf(process.platform === 'win32')('creates the directory with mode 0700 and mail files with 0600', async () => {
    // POSIX modes only; Windows has no such permission bits, so the test is skipped there.
    const root = await tmp()
    const dir = join(root, 'fresh', 'mails')
    expect(await createFileMailer(dir).send(msg, imm)).toEqual({ status: MAIL_STATUS.SENT })
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    const [file] = await readdir(dir)
    expect((await stat(join(dir, file!))).mode & 0o777).toBe(0o600)
  })
  it('returns failed instead of throwing', async () => {
    const dir = await tmp()
    const r = await createFileMailer(join(dir, 'x', '\0bad')).send(msg, imm)
    expect(r.status).toBe(MAIL_STATUS.FAILED)
  })
})

describe('smtp adapter', () => {
  it('passes from, to, subject, text to the transport', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true })
    const mailer = createSmtpMailer({ url: 'unused', from: 'noreply@example.org', transport })
    const spy = vi.spyOn(transport, 'sendMail')
    expect(await mailer.send(msg, imm)).toEqual({ status: MAIL_STATUS.SENT })
    const info = await (spy.mock.results[0]!.value as Promise<{ message: string }>)
    const parsed = JSON.parse(info.message)
    expect(parsed.from.address).toBe('noreply@example.org')
    expect(parsed.to[0].address).toBe('a@example.org')
    expect(parsed.subject).toBe('S')
    expect(parsed.text).toBe('T')
  })
  it('turns a rejecting transport into failed without leaking data', async () => {
    const transport = { sendMail: () => Promise.reject(new Error('boom a@example.org T')) }
    const r = await createSmtpMailer({ url: 'u', from: 'f@example.org', transport }).send(msg, imm)
    expect(r.status).toBe(MAIL_STATUS.FAILED)
    expect(r.reason).toBe('transport_error')
    expect(JSON.stringify(r)).not.toContain('a@example.org')
  })
})

describe('smtp transport options', () => {
  it('requires STARTTLS for smtp:// and sets the three timeouts', () => {
    const spy = vi.spyOn(nodemailer, 'createTransport')
    createSmtpMailer({ url: 'smtp://user:pw@mail.example.org:587', from: 'f@example.org' })
    expect(spy.mock.calls[0]![0]).toMatchObject({
      url: 'smtp://user:pw@mail.example.org:587',
      requireTLS: true,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
  })
  it('smtps:// needs no requireTLS but keeps the timeouts', () => {
    const spy = vi.spyOn(nodemailer, 'createTransport')
    createSmtpMailer({ url: 'smtps://user:pw@mail.example.org:465', from: 'f@example.org' })
    const options = spy.mock.calls[0]![0] as Record<string, unknown>
    expect(options.requireTLS).toBeUndefined()
    expect(options).toMatchObject({ connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 })
  })
})

describe('createMailer', () => {
  it('sends with both priorities', async () => {
    const dir = await tmp()
    const mailer = createMailer(readMailConfig({ MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: dir, NODE_ENV: 'test' }))
    for (const priority of objectValues(MAIL_PRIORITY)) {
      expect((await mailer.send(msg, { priority })).status).toBe(MAIL_STATUS.SENT)
    }
  })
  it('console writes to stdout', async () => {
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const mailer = createMailer(readMailConfig({ MAIL_TRANSPORT: 'console', NODE_ENV: 'development' }))
    expect((await mailer.send(msg, imm)).status).toBe(MAIL_STATUS.SENT)
    const out = spy.mock.calls.map(c => String(c[0])).join('')
    expect(out).toContain('a@example.org')
    expect(out).toContain('T')
  })
  it('smtp works with an injected transport', async () => {
    const mailer = createMailer(
      readMailConfig({ MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtp://x', MAIL_FROM: 'f@example.org', NODE_ENV: 'production' }),
      { smtpTransport: nodemailer.createTransport({ jsonTransport: true }) },
    )
    expect((await mailer.send(msg, imm)).status).toBe(MAIL_STATUS.SENT)
  })
  it('without NODE_ENV the app counts as production: file and console are refused, smtp works', () => {
    expect(readMailConfig({ MAIL_TRANSPORT: 'file' }).nodeEnv).toBe('production')
    for (const t of ['file', 'console']) {
      expect(() => createMailer(readMailConfig({ MAIL_TRANSPORT: t }))).toThrow(MailConfigError)
      expect(() => createMailer(readMailConfig({ MAIL_TRANSPORT: t, NODE_ENV: 'staging' }))).toThrow(MailConfigError)
    }
    const smtp = readMailConfig({ MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtp://x', MAIL_FROM: 'f@example.org' })
    expect(() => createMailer(smtp, { smtpTransport: nodemailer.createTransport({ jsonTransport: true }) })).not.toThrow()
  })
  it.each(['development', 'test'])('file and console work with NODE_ENV=%s', async (env) => {
    const dir = await tmp()
    expect(() => createMailer(readMailConfig({ MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: dir, NODE_ENV: env }))).not.toThrow()
    expect(() => createMailer(readMailConfig({ MAIL_TRANSPORT: 'console', NODE_ENV: env }))).not.toThrow()
  })
  it('refuses file and console in production', () => {
    for (const t of ['file', 'console']) {
      expect(() => createMailer(readMailConfig({ MAIL_TRANSPORT: t, NODE_ENV: 'production' }))).toThrow(MailConfigError)
    }
  })
  it('rejects bad configuration', () => {
    expect(() => readMailConfig({ MAIL_TRANSPORT: 'smtp', MAIL_FROM: 'f@x.org' })).toThrow(MailConfigError)
    expect(() => readMailConfig({ MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtp://x' })).toThrow(MailConfigError)
    expect(() => readMailConfig({ MAIL_TRANSPORT: 'pigeon' })).toThrow(MailConfigError)
    expect(() => readMailConfig({})).toThrow(MailConfigError)
  })
  it('defaults the file directory', () => {
    expect(readMailConfig({ MAIL_TRANSPORT: 'file' }).fileDir).toBe('.data/mails')
  })
})
