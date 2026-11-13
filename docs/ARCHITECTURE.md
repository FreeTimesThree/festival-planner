# Architecture – Helper Planning (Beta)

[Deutsche Version](./ARCHITECTURE.de.md)

Modular monolith: one Nuxt process with clear layers and module boundaries, no separate services; a module can be split out later. Business rules, roles and privacy: see the [Concept](./CONCEPT.md). One PostgreSQL database from Uberspace; Node and Postgres share the account's RAM/CPU limits, so keep the connection pool small.

## Directory structure

```
server/
  api/
    auth/       public: request code, verify code, sign out
    me/         any session: profile, own sessions, push devices, pool consent
    helper/events/[eventId]/...    any member: view slots, sign up/out, inbox
    manager/events/[eventId]/...   manager: slots, stations, staffing, reassign, messages
    owner/events/[eventId]/...     owner: status, archive, delete, helper pool
    platform/...                   platform admin: allowlist
  middleware/   load session, role check by path prefix
  modules/      business logic without HTTP
    identity  events  slots  stations  assignments  messaging  pool  jobs
  database/     client (pg pool), config, schema/ (Drizzle), migrations/ (drizzle-kit SQL)
app/pages/      helper/  manager/  owner/
i18n/locales/   de.json (UI texts, German only for now)
shared/         Zod schemas and types for API and UI
docker/         local PostgreSQL (compose file)
scripts/        license check, licenses page, external URL guard
tests/          Vitest: db, lint, scripts, helpers
```

## Layers and role APIs

Routes are thin; business logic lives in services; the path prefix decides who may call a route.

- **Layers**: a route validates input with Zod, hands the actor (person, event, role) to a service and returns the result. Services know no HTTP and are tested against a real PostgreSQL (PGlite or a test container).
- **Capacity in one transaction with a lock**: the capacity and overlap check lives in `assignments` (`service/steps.ts`). With default isolation, two simultaneous sign-ups can both read "one place free", so the transaction locks the person row first, then the `station_slot` rows of the touched normal stations in ascending (station_id, slot_id) order (`SELECT ... FOR UPDATE`). The floater has no staffing row and takes no lock. `SERIALIZABLE` with retry was rejected (needs retry logic). Helper and manager paths share these steps (event, membership, overlap, capacity); a manager locks the target person, never itself.
- **Overlap**: the service checks that a person has no overlapping slot under the person lock. An exclusion constraint on `assignment` (time range per person, `btree_gist`) is planned as a safety net. `btree_gist` is **not yet available on Uberspace** (announced by support); when the constraint comes, the slot's time range is copied onto the assignment and a slot move must update it.
- **Default deny**: middleware requires a valid session for everything except `auth`.
- **Checks per prefix**: `helper/` requires event membership and concerns only the person themselves; `manager/` also the manager flag, `owner/` the owner flag, `platform/` the platform admin. Owner implies manager implies helper.
- **Handler wrapper** per role (`defineManagerHandler` etc.) makes the check visible in the route, not only in the middleware. Routes without a session use `definePublicHandler` (with rate limit) and live only under `server/api/auth/`. Public pages are marked explicitly in the page meta; a test pins the list.
- **Lock from slot start** applies only to the helper path; `manager/` can always change things. The server checks the slot start time, not the UI.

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
- **Entities are functional**: types and pure functions (derive slot phase, find an overlap), no classes. Row types are derived from the Drizzle schema; add a mapping only when a shape really differs. Pure functions the UI needs live in `shared/`.
- **The service owns the transaction**: `db.transaction(async (tx) => ...)`, normal return = commit, error = rollback. Services receive `deps: { db, clock }` (the clock is injectable for tests). `outbound` functions take `tx` as a parameter and never use a global connection.

## Module boundaries and event bus

- A module imports another only via its `index.ts`, never internal files (lint rule).
- A small in-memory event bus connects the modules: `assignments` publishes "staffing fell below `required`" or "manager reassigned", `messaging` subscribes and notifies managers or helpers. Publishing is `outbound`, subscribing is `inbound`.
- Events are dispatched only **after the commit**, so nothing goes out for a rolled-back change.
- If a module moves into its own service, a message queue replaces the bus; the module interface stays.

## Data model and event status

Rules are in the [Concept](./CONCEPT.md).

![ER diagram of the data model](./images/data_model.svg)

Statuses: `concept` (managers fill the event with slots and stations), `ongoing` (helpers can sign up), `archived` (after the event, before data deletion).

![State diagram of the event status](./images/event_status.svg)

## Sessions and security

- **Table `session`**: hash of a random token, person, last activity. The cookie holds only the token (`HttpOnly`, `Secure`, `SameSite=Lax`).
- **Individually revocable**: a manager can end a single session (lost phone), which a stateless encrypted cookie could not.
- **Validity**: 30 days from the last interaction; timestamp updated at most hourly. Session ID is renewed at login.
- **No access/refresh token pair**: not needed while UI, API and PWA share one origin.
- **CSRF**: `SameSite` plus an origin check on writing calls.
- **Codes**: 8 characters (Crockford Base32), valid a few minutes, single use, locked after a few failures; new-code requests limited per address and IP; verified only together with the address.

## Background jobs and UI

- **Module `jobs`**: mail queue with priorities (codes first) and a mail router over several providers (budget per provider, failover, see the [Concept](./CONCEPT.md)); staggered invitations, deletion run after archiving, helper pool expiry after 24 months, push sending. How jobs run on Uberspace (persistent worker or cron) is open, see the [Concept](./CONCEPT.md).
- **Pages by role** mirror the API prefixes. **Composables per domain module** wrap that module's typed API calls; Zod schemas from `shared/` serve server validation and forms. Nuxt layers only pay off with a second frontend.
- **Date and time**: one central component for date, time and date-time everywhere. Stored as UTC, displayed in Europe/Berlin. Tests cover the clock changes in March and October, midnight crossings and end before start.

## Decisions

### Web app (PWA) instead of Flutter or a native app

Provisional, 8 November 2026; review after the beta.

**Decision**: Nuxt/Vue web app, installable as PWA. Message delivery sits behind a channel interface (inbox, web push, email, later native push). A Capacitor shell around the same app can follow if needed.

**For**: distribution by mail link and code without a store; planning on the laptop is easier with HTML, Nuxt UI and keyboard than with a Flutter canvas; one stack with shared Zod schemas; no store review, developer accounts or review rounds.

**Accepted drawbacks**: web push on iPhone only after adding to the home screen with a tap-granted permission (no automatic install prompt); delivery not guaranteed; less OS integration; depends on Apple's treatment of web apps.

**Countermeasures**: guided install instructions in the iOS browser; important notices always also in the inbox and by email; proposal: personal ICS calendar feed for own shifts.

**When we decide again**: if too many beta helpers cannot install or pushes fail, add the Capacitor shell (native push, store presence) without rewriting the UI. Flutter would be a full UI rewrite, only considered if camera, location or offline writing become necessary. Native cost (mid-2026): Apple Developer Program $99/year, Google Play $25 once; new private Google accounts need 12 testers over 14 days before production.

**Addition 8 November 2026: push is essential during the event.** This argues for testing push early on real devices, not for Flutter. Every helper gets a test push before each event, and managers see "push active" per helper. Beta criterion: if pushes are not reliable on several iPhones and Android devices, build the Capacitor shell before the first real event. The channel interface stays a prerequisite so a native channel can be added without rework.
