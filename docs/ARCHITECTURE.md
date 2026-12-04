# Architecture – Helper Planning (Beta)

Modular monolith: one Nuxt process with clear layers and module boundaries, no separate services; a module can be split out later. Business rules, roles and privacy: see the [Concept](./CONCEPT.md). One PostgreSQL database from Uberspace; Node and Postgres share the account's RAM/CPU limits, so keep the connection pool small: `DATABASE_POOL_MIN=1` and `DATABASE_POOL_MAX=10` are the defaults and the pool grows and shrinks between them on demand. The hourly log line `database pool last hour: in_use_max=… waiting_max=… total_max=… max=…` (a warning when requests had to queue or the maximum was reached) shows the pool peak so the maximum can be tuned; it is to be checked against the Uberspace RAM and CPU limits in the spike.

## Directory structure

```
server/
  api/
    auth/       public: request code, verify code, sign out
    me/         any session: profile, own sessions, push devices, pool consent
    helper/events/[eventId]/...    any member: view shifts, sign up, switch, sign out
    manager/events/[eventId]/...   manager: event, stations, shifts, reassign, messages
    owner/events/[eventId]/...     owner: status, archive, delete, helper pool
    platform/...                   platform admin: allowlist
  middleware/   load session, role check by path prefix
  modules/      business logic without HTTP
    identity  events  shifts  stations  assignments  messaging  pool  jobs
  database/     client (pg pool), config, schema/ (Drizzle), migrations/ (drizzle-kit SQL)
  worker/       mail worker process: entry point and composition of its hook (no HTTP)
app/pages/      helper/  manager/  owner/
i18n/locales/   de.json and en.json (UI texts)
shared/         Zod schemas and types for API and UI
docker/         local PostgreSQL (compose file)
scripts/        license check, licenses page, external URL guard
tests/          Vitest: db, lint, scripts, helpers
```

## Layers and role APIs

Routes are thin; business logic lives in services; the path prefix decides who may call a route.

- **Layers**: a route validates input with Zod, hands the actor (person, event, role) to a service and returns the result. Services know no HTTP and are tested against a real PostgreSQL (PGlite or a test container).
- **Capacity in one transaction with a lock**: the capacity and overlap check lives in `assignments` (`service/steps.ts`). With default isolation, two simultaneous sign-ups can both read "one place free", so the transaction first locks the person row, then the touched `shift` rows in ascending id (`SELECT ... FOR UPDATE`); the shift row also protects the capacity and its times, so `shifts` updates and deletes serialize with sign-ups. `SERIALIZABLE` with retry was rejected (needs retry logic). The `shifts` module takes only the shift row, so no lock cycle is possible. Helper and manager paths share these steps (event, membership, overlap, capacity); a manager locks the target person, never itself.
- **Overlap**: the service checks that a person has no overlapping shift under the person lock (end exclusive). An exclusion constraint on `assignment` (time range per person, `btree_gist`) is planned as a safety net. `btree_gist` is **not yet available on Uberspace** (announced by support); when the constraint comes, the shift's time range is copied onto the assignment and a shift move must update it.
- **Default deny**: middleware requires a valid session for everything except `auth`. The pages follow the same rule: the global route middleware `app/middleware/auth.global.ts` sends a visitor without a session to `/login`, unless the page sets `definePageMeta({ public: true })` (only `/login` for now). The decision is a plain function in `app/utils/auth-guard.ts`; the session is loaded by `app/plugins/session.ts`, also during server rendering.
- **Checks per prefix**: `helper/` requires event membership and concerns only the person themselves; `manager/` also the manager flag, `owner/` the owner flag, `platform/` the platform admin. Owner implies manager implies helper.
- **Handler wrapper** per role (`defineManagerHandler` etc.) makes the check visible in the route, not only in the middleware. The wrappers live in `server/utils/handlers.ts`, the session middleware in `server/middleware/session.ts`. Routes without a session use `definePublicHandler` and live only under `server/api/auth/`. Public pages are marked explicitly in the page meta; a test pins the list.
- **Login limits and mail**: `definePublicHandler` passes the client IP to the service; the limits sit in the identity services and are the typed object `IDENTITY_LIMITS` in `identity/config.ts` (not a table, not environment variables). Unknown addresses get the same answer as known ones, and no mail. Mail goes through `Mailer.send` in `messaging` with `MAIL_PRIORITY.IMMEDIATE` (login codes); Queued mail (invitations) uses `MAIL_PRIORITY.DEFERRABLE` through the outbox, see below.
- **Routes** (events, stations, shifts):
  - `me/events`: `GET` own events with role flags, `POST` create an event (allowlist checked).
  - `manager/events/[eventId]`: `GET`, `PATCH` (name, dates, languages).
  - `owner/events/[eventId]/status`: `POST` (`concept` to `ongoing` and back).
  - `manager/events/[eventId]/stations`: `GET`, `POST`; `stations/[stationId]`: `PATCH`, `DELETE`.
  - `manager/events/[eventId]/shifts`: `GET`, `POST`; `shifts/[shiftId]`: `PATCH`, `DELETE`.
  - `manager/events/[eventId]/members`: `GET` (rows with sign-up count, login status and invitation status `none|queued|sent|failed`), `POST` (`{ addresses, role }`, per-address result `added`, `promoted` or `already_member`); `members/[personId]`: `PATCH` (role), `DELETE` (helper only; deletes the member's sign-ups and logs them); `members/[personId]/login-status`: `GET`; `.../login-release`: `POST`; `.../invitation`: `POST` (sends the invitation again, only in `ongoing` events, at most once a minute per person; 409 `invitation_not_allowed`, 429 with `Retry-After`).
- **Helper routes** (`helper/events/[eventId]/...`, any member, own sign-ups only): `plan`: `GET` (event, stations, shifts with fill counts, `mine` and `mates` for own shifts; for `concept` only the event); `assignments`: `POST` (`{ shiftId }`, sign up); `assignments/[shiftId]`: `DELETE` (sign out); `assignments/[shiftId]/move`: `POST` (`{ toShiftId }`, switch). The writing routes answer the new fill status of the touched shifts. Domain-state conflicts answer 409 with a `code` in the body (`overlap`, `shift_full`, `shift_started`, `name_required`, ...); all codes are in the registry `ERROR_CODE` in `shared/domain/error-code.ts`. Unknown or foreign ids get the neutral 403.
- **Name check for self sign-up**: `signUp` and `changeShift` in the assignments service refuse a person without a name (`NameRequiredError`, 409 `name_required`), checked right after the membership check. Managers assigning people are not checked.
- **Lock from shift start** applies only to the helper path; `manager/` can always change things. The server checks the shift start time, not the UI.

![Layer model of the application](./images/architecture_layers.svg)

Each layer calls only the one below it; modules talk only through their `index.ts` and the event bus.

![Sequence diagram: a helper signs up for a station](./images/assignment_signup_sequence.svg)

## Structure of a module

Four folders by responsibility, decided per module (`assignments`, `messaging`, `identity` use all four; simple ones like `stations`, `pool`, `jobs` stay flat until their logic grows).

```
server/modules/assignments/
  index.ts        public interface (re-exports from inbound and entities)
  inbound/        what the module offers: functions for routes, event bus subscribers
  service/        use cases (e.g. sign up), own the transaction
  entities/       types and pure rules, no database, no side effects
  outbound/       what the module calls: Drizzle queries, channels (mail, push), publishing events
```

- **Dependencies**: lint (`eslint-plugin-boundaries`) enforces three rules: other modules only through `index.ts`; `entities` import nothing from `inbound`, `service` or `outbound`; `outbound` imports nothing from `inbound` or `service`. The call direction `inbound` → `service` → `entities` / `outbound` is a convention checked in review.
- **`service`, not `controller`**: in Nuxt/Nitro a controller reads as the HTTP route; our routes in `server/api` hold no business logic.
- **Entities are functional**: types and pure functions (derive shift phase, find an overlap), no classes. Row types are derived from the Drizzle schema; add a mapping only when a shape really differs. Pure functions the UI needs live in `shared/`.
- **The service owns the transaction**: `db.transaction(async (tx) => ...)`, normal return = commit, error = rollback. Services receive `deps: { db, clock }` (the clock is injectable for tests). `outbound` functions take `tx` as a parameter and never use a global connection.

## Module boundaries and event bus

- A module imports another only via its `index.ts`, never internal files (lint rule).
- A small in-memory event bus connects the modules: `assignments` publishes "manager reassigned" or "sign-up removed by a manager", `messaging` subscribes and notifies managers or helpers. Publishing is `outbound`, subscribing is `inbound`.
- Events are dispatched only **after the commit**, so nothing goes out for a rolled-back change.
- If a module moves into its own service, a message queue replaces the bus; the module interface stays.

## Data model and event status

Rules are in the [Concept](./CONCEPT.md).

![ER diagram of the data model](./images/data_model.svg)

Statuses: `concept` (managers fill the event with stations and shifts), `ongoing` (helpers can sign up), `archived` (after the event, before data deletion).

![State diagram of the event status](./images/event_status.svg)

## Sessions and security

- **Table `session`**: hash of a random token, person, created and last activity; no IP or user agent. The cookie holds only the token (`HttpOnly`, `SameSite=Lax`, `Path=/`); `Secure` and the `__Host-session` name only on https, plain `session` locally.
- **Client IP**: the last `X-Forwarded-For` entry only with `TRUST_PROXY=true`, otherwise the socket address. Used only for the in-memory limits, never stored or logged. What the Uberspace proxy sends is still to be verified in the spike.
- **Individually revocable**: a manager can end a single session (lost phone), which a stateless encrypted cookie could not.
- **Validity**: 30 days from the last interaction, but at most 90 days after the sign-in (then a new code is needed); timestamp updated at most hourly, and the cookie is renewed together with that update (Max-Age 30 days, shortened to the time left under the 90-day cap). Session ID is renewed at login.
- **No access/refresh token pair**: not needed while UI, API and PWA share one origin.
- **CSRF**: `SameSite` plus an origin check on writing calls: the `Origin` header must equal the origin of `APP_BASE_URL`. Exactly one origin is accepted, so a second domain (or `www.`) is rejected with the generic login error even though the page loads. The `__Host-session` cookie is bound to that host as well. Changing the domain therefore means changing `APP_BASE_URL` in `.env` (it also builds the links in mails) and restarting the app and the mail worker.
- **Codes**: 8 characters (Crockford Base32), valid 5 minutes, single use, locked after 5 failures; new-code requests limited per address and IP; verified only together with the address. `login_code` uses a row lock (`FOR UPDATE`) on the newest open code, so parallel guesses are counted one after another.
- **Login signals**: login limits and aggregated in-memory counters write only fixed warning lines without identifiers (counts, number of distinct sources, busiest source); nothing is stored. The platform admin can list affected addresses from `login_code` with `pnpm admin:login-report [--hours N]`.
- **Login release**: a manager (for a member of the event) or the platform admin (for any address) can release a locked login: open codes are invalidated and the address counters (pause, hourly, mail cap) are reset; a network release clears the per-IP counters. Both are logged in `login_release`. They are API calls because the counters live in the server process, not in the database.

## Background jobs and UI

- **Module `messaging`** (mail): the router (`createMailRouterFromConfig`, budgets and failover, reserve for codes; budget log `mail_send`), the outbox (`enqueueMail` in the caller's transaction, table `mail_outbox`, worked off by `runQueueOnce`) and `startMailWorker`. The app builds its router in `server/utils/app-deps.ts` and uses it for login codes only. The worker wires the `onResult` hook in its composition root (`server/worker/compose.ts`): the final result of an invitation mail calls `recordInvitationResult` in `events`, which sets the state in `event_invitation`. `events` enqueues through the `messaging` index and reads no messaging table; the hook is how outcomes come back.
- **Module `jobs`**: deletion run after archiving, helper pool expiry after 24 months, push sending (not built yet). The mail queue is not here (it is in `messaging`, above). How the other jobs run on Uberspace is still open, see the [Concept](./CONCEPT.md). The purge of expired login codes and sessions still runs as a timer in the app process (`startPurgeJob`).
- **Mail worker**: a second Node process, `server/worker/main.ts` (no HTTP, no Nitro), that runs the mail outbox queue and the retention (outbox and budget log, at most hourly, in chunks of 1000). `pnpm build` also bundles it with its dependencies into `.output/worker.mjs`; `pnpm mail:worker` runs it locally. It reads the same environment as the app (`DATABASE_URL`, SMTP secrets) and `config/mail.json` (or `MAIL_CONFIG`) relative to its working directory; `MAIL_WORKER_POLL_MS` sets the poll interval (default 5000). On SIGTERM/SIGINT it stops claiming, finishes the running send and closes the pool. Logs hold fixed texts and counts only. `build-upload-festplan.sh` uploads `.output/` and `config/` and stops and starts the worker service named by `DEPLOY_WORKER_SERVICE` together with the app. The service is a systemd user unit like the app's; the unit file lives on the server, not in the repo. Example:

  ```ini
  [Unit]
  Description=Helferplanung mail worker
  [Service]
  WorkingDirectory=%h/<DEPLOY_APP_DIR>
  EnvironmentFile=%h/<DEPLOY_APP_DIR>/.env
  Environment=NODE_ENV=production
  ExecStart=/usr/bin/node worker.mjs
  Restart=always
  RestartSec=5
  [Install]
  WantedBy=default.target
  ```

  `pnpm mail:test <address>` sends one test mail through the configured router (`IMMEDIATE`) and prints provider and status. On the server (no tsx there) run the bundled `node mail-test.mjs <address>` in the app directory.
- **Pages by role** mirror the API prefixes. **Composables per domain module** wrap that module's typed API calls; Zod schemas from `shared/` serve server validation; the client validates with plain TypeScript (see below). Nuxt layers only pay off with a second frontend.
- **Thin components, logic in TypeScript**: Vue components render and wire events; decisions live in plain TypeScript that can be tested without rendering: `shared/time` (zone conversion, day grouping, phase), `app/utils` (form validation, day and menu logic, error code to message key, shift names) and `app/composables` (typed API clients per domain, session, form state).
- **Zod stays out of the client bundle**: its build puts Zod-internal URLs into the output, which `pnpm check:build` rejects. The forms therefore validate with plain TypeScript in `app/utils` that mirrors the shared schema and returns the same message keys; the frontend tests compare it with the schema on a set of samples (same verdict, body and messages), so the two cannot drift apart. The server always validates with the schema.
- **Event time model**: an event starts at 00:00 of its start day and ends at 24:00 of its end day (00:00 of the next day); optional start and end times narrow this. Everything is stored as UTC and converted in the event zone (`shared/time`). The phase is derived per shift from its times against the event times (`derivePhase`), never stored; the day overview groups shifts by day in the event zone, including setup and teardown days.
- **Frontend tests**: Vitest has a separate `frontend` project (`tests/frontend`, `happy-dom`, `@vue/test-utils`, no database). The tests are light: the logic in `app/utils` and the composables is tested directly, components only by render and basic interaction. The server tests run in two time zones (UTC, Europe/Berlin); the frontend project runs once.
- **Frontend CSS**: our own CSS, no UI library (Nuxt UI was rejected: it brings Tailwind with its own layers, reset and colour system next to ours, and pulls in many dependencies). Cascade layers in this order: `reset`, `base`, `components`, `utilities`; `app/assets/css/main.css` holds no rules, it only declares the order and imports the files into their layers: `reset.css`, `base/tokens-raw.css`, `base/tokens-semantic.css`, `base/base.css` and `utilities.css`. `base.css` also defines the predefined heading classes `.h1` to `.h6` (plain `h1` to `h6` carry no style, so the heading level and the look are decoupled). `utilities.css` holds spacing (`.mt-md`, `.px-lg`, ...), text size and colour classes (`.text-xl`, `.text-muted`), `.sr-only` and `.truncate`. Variables come in three groups: raw (palette and scales), semantic (roles that point to raw values, so a later dark theme only swaps this group, hooked in as `:root[data-theme='dark']` in `tokens-semantic.css`) and component (defined in the component's own styles where needed). The `<style>` blocks of Vue components are wrapped into `@layer components` at build time; styles that must stay unlayered go into a separate plain `.css` file. Breakpoints are fixed values, mobile first with `min-width`: `40rem` and `64rem` (CSS variables do not work in media queries). If a headless helper is needed for dialogs or dropdowns, Reka UI is the candidate (decide when the first dialog is built).
- **Date and time**: one central component for date, time and date-time everywhere. Stored as UTC, displayed in the event's zone. The date helpers `formatDate`, `formatTime` and `formatDateTime` take `(instant, zone, locale)`. Tests cover the clock changes in March and October, midnight crossings and end before start.

## Decisions

### Web app (PWA) instead of Flutter or a native app

Provisional, 8 November 2026; review after the beta.

**Decision**: Nuxt/Vue web app, installable as PWA. Message delivery sits behind a channel interface (inbox, web push, email, later native push). A Capacitor shell around the same app can follow if needed.

**For**: distribution by mail link and code without a store; planning on the laptop is easier with HTML, our own CSS and the keyboard than with a Flutter canvas; one stack with shared Zod schemas; no store review, developer accounts or review rounds.

**Accepted drawbacks**: web push on iPhone only after adding to the home screen with a tap-granted permission (no automatic install prompt); delivery not guaranteed; less OS integration; depends on Apple's treatment of web apps.

**Countermeasures**: guided install instructions in the iOS browser; important notices always also in the inbox and by email; proposal: personal ICS calendar feed for own shifts.

**When we decide again**: if too many beta helpers cannot install or pushes fail, add the Capacitor shell (native push, store presence) without rewriting the UI. Flutter would be a full UI rewrite, only considered if camera, location or offline writing become necessary. Native cost (mid-2026): Apple Developer Program $99/year, Google Play $25 once; new private Google accounts need 12 testers over 14 days before production.

**Addition 8 November 2026: push is essential during the event.** This argues for testing push early on real devices, not for Flutter. Every helper gets a test push before each event, and managers see "push active" per helper. Beta criterion: if pushes are not reliable on several iPhones and Android devices, build the Capacitor shell before the first real event. The channel interface stays a prerequisite so a native channel can be added without rework.
