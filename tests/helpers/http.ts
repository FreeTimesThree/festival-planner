import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, createRouter, toNodeListener, type Router } from 'h3';
import { MAIL_STATUS, type MailMessage, type Mailer } from '#modules/messaging';
import { createRateLimiter, IDENTITY_LIMITS, type IdentityDeps } from '#modules/identity';
import { session } from '../../server/database/schema';
import sessionMiddleware from '../../server/middleware/session';
import { setAppRuntimeForTests, type AppRuntime } from '../../server/utils/app-deps';
import { createRecordingSignals } from './signals';
import { noLoginMailCap } from './login-mails';

export interface TestClock { now: Date }

export interface HarnessOptions {
  db: IdentityDeps['db']
  baseUrl?: string
  trustProxy?: boolean
  limits?: Partial<IdentityDeps['limits']>
  mailer?: Mailer
  proxyWatch?: AppRuntime['proxyWatch']
  /** Set to false to check that the wrappers do not rely on the middleware (default true). */
  middleware?: boolean
  /** Registers the test-only routes. Each route sits under the real session middleware. */
  routes: (router: Router) => void
}

export interface TestResponse {
  status: number
  headers: Headers
  body: unknown
  /** Set-Cookie lines (undefined parts are dropped). */
  setCookie: string[]
}

export interface RequestOptions {
  headers?: Record<string, string>
  body?: unknown
  /** Value of the session token; sent as the cookie that matches the configured base URL. */
  cookie?: string
}

/** A small h3 app on a real local socket, with the session middleware mounted and deps injected into the app runtime. */
export async function createHttpHarness(options: HarnessOptions) {
  const baseUrl = options.baseUrl ?? 'http://localhost:3000';
  const secure = new URL(baseUrl).protocol === 'https:';
  const clock: TestClock = { now: new Date() };
  const sent: MailMessage[] = [];
  const mailer: Mailer = options.mailer ?? {
    async send(message) {
      sent.push(message);
      return { status: MAIL_STATUS.SENT };
    },
  };
  const deps: IdentityDeps = {
    db: options.db,
    clock: () => clock.now,
    mailer,
    limiter: createRateLimiter(() => clock.now),
    loginMails: noLoginMailCap,
    signals: createRecordingSignals(),
    secret: 'test-secret-test-secret-test-secret-0',
    limits: { ...IDENTITY_LIMITS, ...options.limits },
    baseUrl,
    random: n => new Uint8Array(randomBytes(n)),
    sleep: async () => {},
  };
  const runtime: AppRuntime = {
    deps,
    config: { baseUrl, secureCookies: secure, trustProxy: options.trustProxy ?? false },
    proxyWatch: options.proxyWatch ?? null,
  };
  setAppRuntimeForTests(runtime);

  const app = createApp();
  if (options.middleware !== false) {
    app.use(sessionMiddleware);
  }
  const router = createRouter();
  options.routes(router);
  app.use(router);

  const server: Server = createServer(toNodeListener(app));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  // node:http instead of fetch: fetch normalises the path (`..`, `//`) before sending, and the middleware tests need it raw.
  function request(method: string, path: string, opts: RequestOptions = {}): Promise<TestResponse> {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.cookie) {
      headers.cookie = `${secure ? '__Host-session' : 'session'}=${opts.cookie}`;
    }
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = text;
          try {
            parsed = text ? JSON.parse(text) : null;
          }
          catch {
            // keep the raw text
          }
          const responseHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') {
              responseHeaders.set(k, v);
            }
          }
          resolve({ status: res.statusCode ?? 0, headers: responseHeaders, body: parsed, setCookie: res.headers['set-cookie'] ?? [] });
        });
      });
      req.on('error', reject);
      req.end(payload);
    });
  }

  /** Inserts a session row for the person and returns the raw token (what the cookie carries). */
  async function createSessionFor(personId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await options.db.insert(session).values({ personId, tokenHash, createdAt: clock.now, lastActiveAt: clock.now });
    return token;
  }

  return {
    request,
    createSessionFor,
    deps,
    runtime,
    clock,
    sent,
    baseUrl,
    async close() {
      setAppRuntimeForTests(null);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
