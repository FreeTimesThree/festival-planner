import { readMailConfig, type MailConfig } from '#modules/messaging'

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export interface AuthConfig {
  secret: string
  baseUrl: string
  secureCookies: boolean
  trustProxy: boolean
  mail: MailConfig
}

const MIN_SECRET_BYTES = 32
const PLACEHOLDER_PREFIX = 'replace-me'

/** Reads and validates the auth-related environment; any problem throws `ConfigError` so a bad setup stops the start. */
export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig {
  const secret = env.AUTH_SECRET ?? ''
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new ConfigError(`AUTH_SECRET must be at least ${MIN_SECRET_BYTES} bytes`)
  }
  if (secret.startsWith(PLACEHOLDER_PREFIX)) {
    throw new ConfigError('AUTH_SECRET still has the placeholder value from .env.example')
  }

  let url: URL
  try {
    url = new URL(env.APP_BASE_URL?.trim() ?? '')
  }
  catch {
    throw new ConfigError('APP_BASE_URL must be a valid URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConfigError('APP_BASE_URL must use http or https')
  }

  const proxy = env.TRUST_PROXY?.trim()
  if (proxy !== 'true' && proxy !== 'false') {
    throw new ConfigError('TRUST_PROXY must be "true" or "false"')
  }

  let mail: MailConfig
  try {
    mail = readMailConfig(env)
  }
  catch (err) {
    throw new ConfigError(err instanceof Error ? err.message : 'Invalid mail configuration')
  }

  return {
    secret,
    baseUrl: url.href,
    secureCookies: url.protocol === 'https:',
    trustProxy: proxy === 'true',
    mail,
  }
}
