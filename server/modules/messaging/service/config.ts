import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { MailConfigError } from '../entities';

export const MAIL_TRANSPORT = { FILE: 'file', CONSOLE: 'console', SMTP: 'smtp' } as const;
export type MailTransportKind = (typeof MAIL_TRANSPORT)[keyof typeof MAIL_TRANSPORT];

export type MailProviderBudget = { perSecond?: number, perHour?: number, perDay?: number };

/** One configured sending provider; the list order in `MailConfig.providers` is the priority. */
export type MailProviderConfig = {
  name: string
  type: MailTransportKind
  smtpUrl?: string
  /** Own SMTP login for invitation mails; absent means `smtpUrl` serves both kinds. */
  smtpUrlInvitations?: string
  /** Directory for `file` providers. */
  fileDir?: string
  budget: MailProviderBudget
  fromCodes?: string
  fromInvitations?: string
};

export type MailConfig = {
  /** Legacy single-transport view; mirrors the first provider. */
  transport: MailTransportKind
  fileDir: string
  smtpUrl?: string
  from?: string
  nodeEnv: string
  providers: MailProviderConfig[]
  /** Share of every provider budget kept free for login codes (0 to 90). */
  codeReservePercent: number
  /** Optional global cap of login-code mails per hour over all addresses; absent means no cap (provider budgets and per-address limits still apply). */
  loginCodesPerHour?: number
};

export const DEFAULT_MAIL_FILE_DIR = '.data/mails';
export const DEFAULT_CODE_RESERVE_PERCENT = 20;
export const DEFAULT_PROVIDER_NAME = 'default';

/** Documented provider limits, used only when the JSON gives no budget for a provider of that name. */
export const DEFAULT_PROVIDER_BUDGETS: Record<string, MailProviderBudget> = {
  uberspace: { perHour: 60 },
  scaleway: { perSecond: 5, perHour: 3000 },
};

type Env = Record<string, string | undefined>;

export const DEFAULT_MAIL_CONFIG_PATH = 'config/mail.json';

const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be an environment variable name');

const providerSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'must match [a-z][a-z0-9_]*'),
  type: z.enum([MAIL_TRANSPORT.SMTP, MAIL_TRANSPORT.FILE]),
  smtpUrlEnv: envName.optional(),
  /** Optional second SMTP login for invitation mails (a provider whose sender addresses are separate mailboxes). */
  smtpUrlEnvInvitations: envName.optional(),
  dir: z.string().min(1).optional(),
  budget: z.strictObject({
    perSecond: z.number().int().positive().optional(),
    perHour: z.number().int().positive().optional(),
    perDay: z.number().int().positive().optional(),
  }).optional(),
  from: z.strictObject({
    codes: z.string().min(1).optional(),
    invitations: z.string().min(1).optional(),
  }).optional(),
});

const fileSchema = z.strictObject({
  codeReservePercent: z.number().int().min(0).max(90).optional(),
  loginCodesPerHour: z.number().int().positive().optional(),
  providers: z.array(providerSchema).min(1),
});

/** Builds a message from field paths and rule texts only, so no configured value (secret) can leak. */
function describeIssues(issues: z.core.$ZodIssue[]): string {
  return issues.map((i) => {
    const where = i.path.length ? i.path.join('.') : '(root)';
    const keys = i.code === 'unrecognized_keys' ? ` ${i.keys.join(', ')}` : '';
    return `${where}: ${i.message}${keys}`;
  }).join('; ');
}

/**
 * Pure validation of the parsed JSON file plus the secrets in `env`.
 * `source` only names the file in error messages.
 */
export function parseMailConfig(json: unknown, env: Env, source = DEFAULT_MAIL_CONFIG_PATH): MailConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'production';
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) {
    throw new MailConfigError(`Invalid mail config ${source}: ${describeIssues(parsed.error.issues)}`);
  }
  const file = parsed.data;
  const seen = new Set<string>();
  const providers = file.providers.map((p, i): MailProviderConfig => {
    const where = `Mail config ${source}, providers[${i}] (${p.name})`;
    if (seen.has(p.name)) {
      throw new MailConfigError(`${where}: duplicate provider name`);
    }
    seen.add(p.name);
    if (nodeEnv === 'production' && p.type !== MAIL_TRANSPORT.SMTP) {
      throw new MailConfigError(`${where}: type ${p.type} is not allowed in production`);
    }
    // Documented provider limits, used only when the JSON gives no budget for the provider.
    const hasBudget = !!p.budget && Object.values(p.budget).some(v => v !== undefined);
    const budget: MailProviderBudget = hasBudget ? p.budget! : { ...DEFAULT_PROVIDER_BUDGETS[p.name] };
    // One sender may serve both kinds.
    const fromCodes = p.from?.codes ?? p.from?.invitations;
    const fromInvitations = p.from?.invitations ?? p.from?.codes;
    const provider: MailProviderConfig = { name: p.name, type: p.type, budget, fromCodes, fromInvitations };
    if (p.type === MAIL_TRANSPORT.SMTP) {
      if (!p.smtpUrlEnv) {
        throw new MailConfigError(`${where}: smtpUrlEnv is required for type smtp`);
      }
      const url = env[p.smtpUrlEnv]?.trim();
      if (!url) {
        throw new MailConfigError(`${where}: environment variable ${p.smtpUrlEnv} is not set or empty`);
      }
      if (!fromCodes) {
        throw new MailConfigError(`${where}: from.codes or from.invitations is required for type smtp`);
      }
      provider.smtpUrl = url;
      if (p.smtpUrlEnvInvitations) {
        const invitationsUrl = env[p.smtpUrlEnvInvitations]?.trim();
        if (!invitationsUrl) {
          throw new MailConfigError(`${where}: environment variable ${p.smtpUrlEnvInvitations} is not set or empty`);
        }
        provider.smtpUrlInvitations = invitationsUrl;
      }
    }
    else {
      if (p.smtpUrlEnvInvitations) {
        throw new MailConfigError(`${where}: smtpUrlEnvInvitations is only allowed for type smtp`);
      }
      provider.fileDir = p.dir ?? `${DEFAULT_MAIL_FILE_DIR}/${p.name}`;
    }
    return provider;
  });
  const codeReservePercent = file.codeReservePercent ?? DEFAULT_CODE_RESERVE_PERCENT;
  return withMirror(providers, nodeEnv, codeReservePercent, file.loginCodesPerHour);
}

function withMirror(providers: MailProviderConfig[], nodeEnv: string, codeReservePercent: number, explicitCap?: number): MailConfig {
  const first = providers[0]!;
  return {
    transport: first.type,
    fileDir: first.fileDir ?? DEFAULT_MAIL_FILE_DIR,
    smtpUrl: first.smtpUrl,
    from: first.fromCodes,
    nodeEnv,
    providers,
    codeReservePercent,
    loginCodesPerHour: explicitCap,
  };
}

/** Reads and validates the JSON file at `path` (relative to the working directory). */
export function loadMailConfig(env: Env, path = env.MAIL_CONFIG?.trim() || DEFAULT_MAIL_CONFIG_PATH): MailConfig {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  }
  catch {
    throw new MailConfigError(`Cannot read mail config file ${path}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  }
  catch {
    throw new MailConfigError(`Mail config file ${path} is not valid JSON`);
  }
  return parseMailConfig(json, env, path);
}

/** Precedence: MAIL_CONFIG (JSON file), else MAIL_TRANSPORT (legacy single provider), else config/mail.json. */
export function readMailConfig(env: Env): MailConfig {
  if (!env.MAIL_CONFIG?.trim() && env.MAIL_TRANSPORT?.trim()) {
    return readLegacyMailConfig(env, env.NODE_ENV?.trim() || 'production');
  }
  return loadMailConfig(env);
}

function readLegacyMailConfig(env: Env, nodeEnv: string): MailConfig {
  const transport = env.MAIL_TRANSPORT?.trim();
  if (!transport) {
    throw new MailConfigError('MAIL_TRANSPORT is not set');
  }
  if (!(Object.values(MAIL_TRANSPORT) as string[]).includes(transport)) {
    throw new MailConfigError(`Unknown MAIL_TRANSPORT: ${transport}`);
  }
  const smtpUrl = env.SMTP_URL?.trim() || undefined;
  const from = env.MAIL_FROM?.trim() || undefined;
  if (transport === MAIL_TRANSPORT.SMTP) {
    if (!smtpUrl) {
      throw new MailConfigError('SMTP_URL is required for MAIL_TRANSPORT=smtp');
    }
    if (!from) {
      throw new MailConfigError('MAIL_FROM is required for MAIL_TRANSPORT=smtp');
    }
  }
  const fileDir = env.MAIL_FILE_DIR?.trim() || DEFAULT_MAIL_FILE_DIR;
  const providers: MailProviderConfig[] = [{
    name: DEFAULT_PROVIDER_NAME,
    type: transport as MailTransportKind,
    smtpUrl,
    fileDir: transport === MAIL_TRANSPORT.FILE ? fileDir : undefined,
    budget: {},
    fromCodes: from,
    fromInvitations: from,
  }];
  // Fails closed: without NODE_ENV the app counts as production.
  return withMirror(providers, nodeEnv, DEFAULT_CODE_RESERVE_PERCENT);
}
