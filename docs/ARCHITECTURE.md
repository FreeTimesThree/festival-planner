# Architecture – Helper Planning (Beta)

[Deutsche Version](./ARCHITECTURE.de.md)

## Overview

The app is a modular monolith: one Nuxt process with clear layers and module boundaries, without separate services. If a module is split out later, the boundaries are already in place. Business rules, data model, roles and privacy are described in the [Concept](./CONCEPT.md); this document only describes the structure of the code.

- **Separation by domain**: Each domain (identity, events, slots, stations, assignments, messaging, pool, jobs) is its own module.
- **Separation by role**: The API is split by role into separate paths that are protected at different levels.
- **Business logic without HTTP**: Services know neither routes nor cookies and can be tested on their own.
- **One process, one PostgreSQL database**: Uberspace provides PostgreSQL, and the app needs no further infrastructure. Node and PostgreSQL share the limits of the Uberspace account (according to the changelog, RAM and CPU are limited per asteroid), so the connection pool stays small.

## Directory structure

The server is cut by role (api), cross-cutting concerns (middleware) and domain (modules); shared types live in `shared/`.

```
server/
  api/
    auth/       public: request code, verify code, sign out
    me/         any session: profile, own sessions, push devices, pool consent
    helper/events/[eventId]/...    any member: view slots, sign up and out, inbox
    manager/events/[eventId]/...   manager: slots, stations, staffing, reassign, messages
    owner/events/[eventId]/...     owner: status, archive, delete, helper pool
    platform/...                   platform admin: allowlist
  middleware/   load session, role check by path prefix
  modules/      business logic without HTTP
    identity  events  slots  stations  assignments  messaging  pool  jobs
shared/         Zod schemas and types for API and UI
pages/
  helper/  manager/  owner/
```

## Layers and role APIs

Routes are thin, the business logic lives in services, and the path prefix of a route decides who may call it.

- **Layers**: A route validates the input with Zod, hands the actor (person, event, role) to a service and returns the result. Services in `modules/` know no HTTP and receive the database transaction. This way they can be tested without a server against a real PostgreSQL instance (PGlite in-process or a test container).
- **Core rule in one transaction**: The capacity and overlap check of a sign-up lives in the `assignments` module and runs as a single transaction.
- **Explicit lock**: With the default isolation level, PostgreSQL does not prevent two simultaneous sign-ups from both reading "one place free" and both inserting. The transaction therefore locks the staffing row (`SELECT ... FOR UPDATE` on `station_slot`) before it counts. The alternative `SERIALIZABLE` with retry was rejected because it needs retry logic. Springer (floater) has no staffing row and takes no lock, because it has no capacity limit.
- **Overlap in the database**: The rule "never in two overlapping slots" should be enforced by an exclusion constraint on `assignment` (time range per person, extension `btree_gist`). For this, the slot's time range is copied onto the assignment and has to be updated when a manager moves a slot. Whether `btree_gist` is available on Uberspace **still has to be checked**; without the extension the service checks the overlap under a lock on the person row.
- **Default deny**: A middleware requires a valid session for everything except `auth`. A new route cannot be left open by accident.
- **Check per prefix**: `helper/` requires membership in the event and only ever concerns the person themselves. `manager/` additionally requires the manager flag, `owner/` the owner flag, `platform/` the platform admin. The owner is always also a manager, and every manager is also a helper.
- **Handler wrapper**: There is one wrapper per role (`defineManagerHandler` and so on), so the check is visible in the route's code and does not live only in the middleware.
- **Lock from slot start** applies only to the helper path. Via `manager/` everything stays changeable at any time. The server checks the slot's start time, not the UI.

### Layer model

From top to bottom, each layer only calls the one directly below it. Modules talk to each other only through their `index.ts` and the event bus.

![Layer model of the application](./images/architecture_layers.svg)

### Flow of a sign-up

The sequence diagram shows how the layers work together when a helper signs up: the service owns the transaction and locks the staffing row, the functions in `outbound` run inside that transaction, and the event goes to the event bus only after the commit.

![Sequence diagram: a helper signs up for a station](./images/assignment_signup_sequence.svg)

## Structure of a module

Inside a module, four folders separate by responsibility. Whether a module needs all four is decided per module: `assignments`, `messaging` and `identity` have enough logic for it, while mostly simple modules such as `stations`, `pool` or `jobs` stay flat until their logic grows.

```
server/modules/assignments/
  index.ts        public interface of the module (re-exports from inbound)
  inbound/        what the module offers: functions for the routes, subscribers to event bus events
  service/        use cases (e.g. sign up), own the transaction
  entities/       types and pure rules, without database and without side effects
  outbound/       what the module calls: Drizzle queries, channels (mail, push), publishing events
```

- **Direction of dependencies**: `inbound` calls `service`, `service` uses `entities` and `outbound`, `outbound` uses `entities`. Nothing reaches in the other direction. The lint rule (e.g. `eslint-plugin-boundaries`) enforces this inside a module as well.
- **Name `service` instead of `controller`**: In Nuxt and Nitro, people associate a controller with the HTTP route. Our routes in `server/api` are thin and contain no business logic.
- **Entities are functional**: Types and pure functions (e.g. derive the phase of a slot, find an overlap), no classes. The row types are derived from the Drizzle schema; a mapping is only added when a shape really differs. Pure functions that the UI needs as well live in `shared/`.
- **The service owns the transaction**: The service decides when a transaction begins and whether it is committed or rolled back (`db.transaction(async (tx) => ...)`: a normal return is a commit, an error is a rollback). The functions in `outbound` receive the transaction as a parameter and work only inside that scope, never on a global connection. Events for the event bus are sent only after the commit.
- **Event bus**: Publishing events is `outbound`, subscribing to events is `inbound`.

## Module boundaries and event bus

A module knows only the public interface of the others, and effects across module boundaries travel as events.

- **Public interface**: A module imports from another only its `index.ts`, never internal files. This is enforced with a lint rule (e.g. `eslint-plugin-boundaries`).
- **In-process event bus**: A small in-memory bus connects the modules. `assignments` reports "staffing fell below `required`" or "manager reassigned", `messaging` subscribes to that and notifies managers or helpers. The staffing module thus knows nothing about messaging.
- **Transaction boundary**: Events are dispatched only after the transaction commits, so no message goes out for a change that was rolled back.
- **Splitting out later**: If a module moves into its own service, a message queue replaces the event bus, and the module interface stays the same.

## Data model

The business rules for the data model are in the [Concept](./CONCEPT.md); the diagram is here.

![ER diagram of the data model](./images/data_model.svg)

## Event status

Every event goes through three statuses: `concept`, `ongoing` and `archived`.

- `concept` is the state right after creation, before helpers can sign up, while the managers fill the event with slots and stations.
- `ongoing` means that helpers can sign up.
- `archived` is the state after the event has taken place, before the data is deleted.

![State diagram of the event status](./images/event_status.svg)

## Sessions and security

The session lives in its own table and can be ended individually, because the cookie contains only a random token.

- **Table `session`**: It stores the hash of a random token, the person and the time of the last activity. The cookie contains only the token (`HttpOnly`, `Secure`, `SameSite=Lax`).
- **Individually revocable**: A manager can end a single session, for example for a lost phone. A purely encrypted cookie session without server-side state could not do that.
- **Validity**: 30 days from the last interaction. The timestamp is updated at most hourly, so that not every click triggers a write.
- **Rotation**: The session ID is renewed at login.
- **No access/refresh token pair**: It is not needed as long as UI, API and PWA come from the same origin.
- **CSRF**: `SameSite` and an origin check on writing calls are enough.
- **Codes**: 6 digits, valid for a few minutes, single use, locked after a few failed attempts; requests for new codes are limited per address and IP.

## Background jobs and UI

Scheduled tasks live in their own module, and the UI mirrors the roles of the API.

- **Module `jobs`**: Mail queue with rate limit (invitations are sent staggered), deletion run after an event is archived, expiry of the helper pool after 24 months, and push sending.
- **Pages by role**: `pages/helper/`, `pages/manager/` and `pages/owner/` mirror the API prefixes.
- **Composables per domain module**: Each composable wraps the typed API calls of its module. The Zod schemas from `shared/` serve both validation on the server and the forms.
- **Nuxt layers** only pay off once a second frontend is added.

**Date and time**: A central component for date, time and date with time is used everywhere, so that input and validation behave the same. Times are stored in UTC and displayed in Europe/Berlin (see Concept). Dedicated tests cover the clock change in March and October, midnight crossings and an end before the start.

Open: How background jobs run on Uberspace (persistent worker or cron job) has not been settled yet and is listed in the [Concept](./CONCEPT.md) under open points.

## Decisions

### Web app (PWA) instead of Flutter or a native app

Provisional decision of 8 November 2026, to be reviewed after the beta.

**Decision**: The UI is a Nuxt/Vue web app, installable as a PWA. Message delivery sits behind a channel interface (inbox, web push, email, later native push), so the rest of the app does not depend on how a message arrives. If needed, a Capacitor shell around the same web app can follow later.

**In favour**

- Distribution by mail link and code, without searching a store and without installing from a store.
- Planning on the laptop is easier to build with HTML, Nuxt UI and keyboard operation than with a canvas such as Flutter in the browser.
- One stack with shared Zod schemas for server and UI; updates appear without store review.
- No developer accounts and no review rounds.

**Disadvantages we knowingly accept**

- Web push on the iPhone works only after adding the app to the home screen and with permission granted by a tap; there is no automatic install prompt.
- Delivery of pushes is not guaranteed.
- Less integration with the operating system (no widget, hardly any background functions).
- The possibilities depend on how Apple treats web apps.

**Countermeasures**

- A guided installation instruction in the app when it runs in the iOS browser.
- Important notifications are always also in the inbox and go out by email.
- Proposal: a personal calendar subscription (ICS) for one's own shifts, as operating system integration without a native app.

**When we decide again**

- If too many helpers in the beta cannot manage the installation or pushes fail to arrive, the Capacitor shell for native push and a store presence is added, without rewriting the UI.
- Flutter would be a rewrite of the entire UI and would only be considered if features such as camera, location or writing without network become necessary.
- Cost of the native variant (as of mid-2026): Apple Developer Program 99 US dollars per year, Google Play 25 US dollars once; new private Google accounts need a test with at least 12 testers over 14 days before production.

**Addition of 8 November 2026: push is essential during the event.**

- This gives more weight to the disadvantage "delivery not guaranteed". It does not argue for Flutter, but for testing push early and with real devices.
- Before every event, each helper gets a test push, and the status "push active" is visible to managers per helper.
- Beta criterion: If pushes do not arrive reliably on several iPhones and Android devices, the Capacitor shell is built before the first real event, not after.
- The channel interface (inbox, web push, email) remains a prerequisite so that a native channel can be added later without rework.
