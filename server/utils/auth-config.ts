import { readMailConfig, type MailConfig } from '#modules/messaging';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface AuthConfig {
  secret: string
  baseUrl: string
  secureCookies: boolean
  trustProxy: boolean
  mail: MailConfig
  /** Operator overrides of the two per-IP limits; absent keys keep `IDENTITY_LIMITS`. */
  limitOverrides: { requestsPerIpPerHour?: number, verifyFailuresPerIpPerHour?: number }
}

const MIN_SECRET_BYTES = 32;
const PLACEHOLDER_PREFIX = 'replace-me';

/** Reads and validates the auth-related environment; any problem throws `ConfigError` so a bad setup stops the start. */
export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig {
  const secret = env.AUTH_SECRET ?? '';
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new ConfigError(`AUTH_SECRET must be at least ${MIN_SECRET_BYTES} bytes`);
  }
  if (secret.startsWith(PLACEHOLDER_PREFIX)) {
    throw new ConfigError('AUTH_SECRET still has the placeholder value from .env.example');
  }

  let url: URL;
  try {
    url = new URL(env.APP_BASE_URL?.trim() ?? '');
  }
  catch {
    throw new ConfigError('APP_BASE_URL must be a valid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConfigError('APP_BASE_URL must use http or https');
  }

  const host = url.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  const devOrTest = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (url.protocol === 'http:' && !local && !devOrTest) {
    throw new ConfigError('APP_BASE_URL must use https (http is allowed only for localhost or with NODE_ENV=development or test)');
  }

  const proxy = env.TRUST_PROXY?.trim();
  if (proxy !== 'true' && proxy !== 'false') {
    throw new ConfigError('TRUST_PROXY must be "true" or "false"');
  }

  let mail: MailConfig;
  try {
    mail = readMailConfig(env);
  }
  catch (err) {
    throw new ConfigError(err instanceof Error ? err.message : 'Invalid mail configuration');
  }

  return {
    secret,
    baseUrl: url.href,
    secureCookies: url.protocol === 'https:',
    trustProxy: proxy === 'true',
    mail,
    limitOverrides: {
      ...readLimit(env, 'LOGIN_REQUESTS_PER_IP_PER_HOUR', 'requestsPerIpPerHour'),
      ...readLimit(env, 'LOGIN_FAILURES_PER_IP_PER_HOUR', 'verifyFailuresPerIpPerHour'),
    },
  };
}

const OVERRIDE_MIN = 20;
const OVERRIDE_MAX = 5000;

function readLimit<K extends string>(env: Record<string, string | undefined>, name: string, key: K): Partial<Record<K, number>> {
  const raw = env[name];
  if (raw === undefined) {
    return {};
  }
  const value = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(value) || value < OVERRIDE_MIN || value > OVERRIDE_MAX) {
    throw new ConfigError(`${name} must be a whole number between ${OVERRIDE_MIN} and ${OVERRIDE_MAX}`);
  }
  return { [key]: value } as Record<K, number>;
}
