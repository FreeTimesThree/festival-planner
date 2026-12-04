import { defineEventHandler, getHeader, getQuery, getRouterParam, readBody } from 'h3';
import type { EventHandler, H3Event } from 'h3';
import type { z } from 'zod';
import { ForbiddenError, hasRole, isPlatformAdmin, resolveEventAccess, ROLE, type IdentityDeps, type Role } from '#modules/identity';
import { parseOrThrow } from '#shared/errors';
import type { Locale } from '#shared/domain/locale';
import { getAppRuntime, type AppRuntime } from './app-deps';
import { clientIp } from './client-ip';
import { respondError } from './respond-error';
import { resolveRequestLocale } from './request-locale';
import { loadAuth, requireAuth, type Auth } from './session-auth';

export interface HandlerOptions<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined> {
  body?: B
  query?: Q
}

type Out<S> = S extends z.ZodType ? z.output<S> : undefined;

export interface Access { isManager: boolean, isOwner: boolean }

interface BaseContext<B, Q> {
  /** The h3 event. */
  event: H3Event
  deps: IdentityDeps
  body: Out<B>
  query: Out<Q>
}
export interface PublicContext<B, Q> extends BaseContext<B, Q> {
  /** The session if there is a valid one; public routes do not need it. */
  auth: Auth | null
  ip: string
  locale: Locale | undefined
}
export interface SessionContext<B, Q> extends BaseContext<B, Q> {
  auth: Auth
}
export interface EventContext<B, Q> extends SessionContext<B, Q> {
  eventId: string
  access: Access
}

const WRITING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CSRF check for writing calls: `Origin` must equal the origin of the base URL; without `Origin`,
 * `Sec-Fetch-Site` must be `same-origin` or `none`; with neither header the call is refused.
 */
export function assertSameOrigin(event: H3Event, baseUrl: string): void {
  if (!WRITING_METHODS.has(event.method)) {
    return;
  }
  const origin = getHeader(event, 'origin');
  if (origin !== undefined) {
    if (origin === new URL(baseUrl).origin) {
      return;
    }
    throw new ForbiddenError();
  }
  const site = getHeader(event, 'sec-fetch-site');
  if (site === 'same-origin' || site === 'none') {
    return;
  }
  throw new ForbiddenError();
}

async function parseInput<B, Q>(event: H3Event, options: HandlerOptions<z.ZodType | undefined, z.ZodType | undefined>) {
  const body = options.body ? parseOrThrow(options.body, await readBody(event).catch(() => undefined)) : undefined;
  const query = options.query ? parseOrThrow(options.query, getQuery(event)) : undefined;
  return { body, query } as { body: Out<B>, query: Out<Q> };
}

/** Common frame: origin check, then the role-specific `build`, then the handler; every error goes through `toHttpError`. */
function wrap<Ctx, B extends z.ZodType | undefined, Q extends z.ZodType | undefined, R>(
  options: HandlerOptions<B, Q>,
  handler: (ctx: Ctx) => R | Promise<R>,
  build: (event: H3Event, runtime: AppRuntime) => Promise<object>,
  assemble: (base: object, input: { body: Out<B>, query: Out<Q> }) => object = (base, input) => ({ ...base, ...input }),
): EventHandler {
  return defineEventHandler(async (event) => {
    try {
      const runtime = getAppRuntime();
      assertSameOrigin(event, runtime.config.baseUrl);
      // Order: origin, session and role, then input validation (no validation hints for callers who may not call).
      const base = await build(event, runtime);
      const ctx = assemble(base, await parseInput<B, Q>(event, options)) as Ctx;
      return (await handler(ctx)) ?? null;
    }
    catch (err) {
      return respondError(event, err);
    }
  });
}

// Both call shapes: `defineXHandler(handler)` and `defineXHandler(options, handler)`.
function split<O, H>(a: O | H, b: H | undefined): [O, H] {
  return typeof a === 'function' ? [{} as O, a as H] : [a as O, b as H];
}

async function eventContext(event: H3Event, runtime: AppRuntime, required: Role) {
  const auth = await requireAuth(event, runtime);
  const eventId = getRouterParam(event, 'eventId');
  // A malformed id is answered like "not a member": no hint whether the event exists.
  if (!eventId || !UUID.test(eventId)) {
    throw new ForbiddenError();
  }
  const access = await resolveEventAccess(runtime.deps, { personId: auth.person.id, eventId });
  if (!access || !hasRole(access, required)) {
    throw new ForbiddenError();
  }
  return { event, deps: runtime.deps, auth, eventId, access };
}

type Opts<B, Q> = HandlerOptions<B & (z.ZodType | undefined), Q & (z.ZodType | undefined)>;

/** No session needed (login). Limits live in the services; the origin check still applies to writing calls. */
export function definePublicHandler<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, R = unknown>(
  options: Opts<B, Q>, handler: (ctx: PublicContext<B, Q>) => R | Promise<R>,
): EventHandler;
export function definePublicHandler<R>(handler: (ctx: PublicContext<undefined, undefined>) => R | Promise<R>): EventHandler;
export function definePublicHandler(a: unknown, b?: unknown): EventHandler {
  const [options, handler] = split<HandlerOptions, (ctx: PublicContext<z.ZodType | undefined, z.ZodType | undefined>) => unknown>(a as never, b as never);
  return wrap(
    options,
    handler,
    async (event, runtime) => ({
      event, deps: runtime.deps, auth: await loadAuth(event, runtime), ip: clientIp(event, runtime.config.trustProxy),
    }),
    (base, input) => ({
      ...base,
      ...input,
      locale: resolveRequestLocale((base as { event: H3Event }).event, (input.body as { locale?: unknown } | undefined)?.locale),
    }),
  );
}

/** Any signed-in person (`me/`). */
export function defineSessionHandler<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, R = unknown>(
  options: Opts<B, Q>, handler: (ctx: SessionContext<B, Q>) => R | Promise<R>,
): EventHandler;
export function defineSessionHandler<R>(handler: (ctx: SessionContext<undefined, undefined>) => R | Promise<R>): EventHandler;
export function defineSessionHandler(a: unknown, b?: unknown): EventHandler {
  const [options, handler] = split<HandlerOptions, (ctx: SessionContext<z.ZodType | undefined, z.ZodType | undefined>) => unknown>(a as never, b as never);
  return wrap(options, handler, async (event, runtime) => ({
    event, deps: runtime.deps, auth: await requireAuth(event, runtime),
  }));
}

function eventWrapper(required: Role) {
  function define<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, R = unknown>(
    options: Opts<B, Q>, handler: (ctx: EventContext<B, Q>) => R | Promise<R>,
  ): EventHandler;
  function define<R>(handler: (ctx: EventContext<undefined, undefined>) => R | Promise<R>): EventHandler;
  function define(a: unknown, b?: unknown): EventHandler {
    const [options, handler] = split<HandlerOptions, (ctx: EventContext<z.ZodType | undefined, z.ZodType | undefined>) => unknown>(a as never, b as never);
    return wrap(options, handler, (event, runtime) => eventContext(event, runtime, required));
  }
  return define;
}

/** Route param `eventId`; any member of the event (owner implies manager implies helper). */
export const defineHelperHandler = eventWrapper(ROLE.HELPER);
/** Manager or owner of the event. */
export const defineManagerHandler = eventWrapper(ROLE.MANAGER);
/** Owner of the event. */
export const defineOwnerHandler = eventWrapper(ROLE.OWNER);

/** Platform admin, decided by the e-mail of the session. */
export function definePlatformHandler<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, R = unknown>(
  options: Opts<B, Q>, handler: (ctx: SessionContext<B, Q>) => R | Promise<R>,
): EventHandler;
export function definePlatformHandler<R>(handler: (ctx: SessionContext<undefined, undefined>) => R | Promise<R>): EventHandler;
export function definePlatformHandler(a: unknown, b?: unknown): EventHandler {
  const [options, handler] = split<HandlerOptions, (ctx: SessionContext<z.ZodType | undefined, z.ZodType | undefined>) => unknown>(a as never, b as never);
  return wrap(options, handler, async (event, runtime) => {
    const auth = await requireAuth(event, runtime);
    if (!(await isPlatformAdmin(runtime.deps, auth.person.email))) {
      throw new ForbiddenError();
    }
    return { event, deps: runtime.deps, auth };
  });
}
