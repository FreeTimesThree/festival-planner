# Helper Planning – Concept (Beta)

[Deutsche Version](./CONCEPT.de.md)

## Overview and goals

The app replaces Excel lists and WhatsApp groups when planning an event with many helpers. The first example is a bike festival in Freiburg im Breisgau.

- **Managers** plan slots, stations and staffing and can see at any time where helpers are missing.
- **Helpers** sign up themselves, see their plan for the day and receive messages even when the phone is in their pocket (installable PWA with web push).
- **No tracking, no ads**: no analytics, no third-party maps or fonts, logs without personal IP addresses, data stays in the EU.
- **Cheap to run**: a small Node process with PostgreSQL on Uberspace, email sending through its SMTP.

Beta frame: The data model is multi-tenant from the start (event ID in every table). For now, only people on an allowlist maintained by the platform admin may create events. There is no limit on active events per owner in the beta; it comes after the beta. Later, the allowlist can be replaced by open registration with a rate limit without changing the model. The UI is German only at first, with an i18n structure for later languages.

## Roles and permissions

There are four roles. Platform admin applies to the whole installation, the other three apply per event, and a person can have different roles in different events.

| Role | Applies to | May |
| --- | --- | --- |
| Platform admin | whole platform | maintain the owner allowlist |
| Owner | one event | create, archive and delete an event; everything a manager may do; use the helper pool |
| Manager | one event | change event data, slots, stations and staffing; manage manager emails and helper emails; reassign or remove helpers at any time; send messages; end sessions |
| Helper | one event | sign up, change, sign out (until slot start); inbox; messages to managers or their own station |

The owner is always also a manager, and every manager is also a helper: they can sign up for slots at stations like anyone else and then appear in the staffing. If they sign up as Springer (floater), they are listed there as Springer; if they sign up at a station, they count there as a helper of that station. There is no exception for the "not signed up" list and the reminders. Managers and helpers are invited by email address and sign in without a password.

## Event and slots

An event has only a start and an end. Everything else is slots, and the phase of a slot follows from its position.

- **Slot**: A time window with name, start and end. Managers create slots at any time, before, during and after the event.
- **Phase as a derived label**: If a slot begins before the event start, it is called *setup* (Aufbau). If it ends after the event end, it is called *teardown* (Abbau). If it lies in between, it is called *event*. Overlaps (setup into the event start, teardown from the last day) need no maintenance of phase times. If a manager moves the start or end, only the labels change, nothing becomes invalid.
- **Input validation**: The only check is that the end lies after the start. There is no maximum length or other plausibility rule for slots; the manager who creates the slot is responsible for it.
- **Time zone**: fixed Europe/Berlin, in a single constant. Times are stored as UTC in `timestamptz` columns (never as `timestamp` without time zone) and displayed in event time, so that time zones can be added later without a data migration.

**Event status** (stored): `concept`, `ongoing`, `archived`.

| Status | Meaning |
| --- | --- |
| `concept` | Managers set up slots, stations and staffing; helpers can be invited but do not see sign-up yet |
| `ongoing` | open for helpers: sign-up, change and sign-out until slot start |
| `archived` | read-only; the deletion period runs; only the owner triggers this |

`ongoing` means "open for helpers", not "the event is running right now". Whether the event is running or over is derived from start and end. Going back from `ongoing` to `concept` is only possible while there are no sign-ups.

## Stations and staffing

The number of helpers needed depends on the combination of station and slot, not on the station alone.

- **Station**: belongs to the event, not to a phase, and has a name and an optional location description as free text ("North entrance", "Meadow behind the hall"). OpenStreetMap links come later; maps with embedded tiles do not exist, because they would send each helper's IP to third parties.
- **Staffing** (`station_slot`): defines how many helpers a station needs in a slot. `required` is mandatory; without a number, the station cannot be released in that slot. An empty cell means: the station is not staffed in this slot, nobody can sign up there.
- **No default value** per station; the number is entered by hand for each cell.
- **Shortcuts** in the manager matrix: set one number for a station across several slots (fill row) and copy the staffing of a slot to other slots.
- **Change during operation**: Managers can change the number at any time. If it falls below the number of people signed up, nobody is removed; the cell shows as overstaffed, and the manager decides.

Example of the matrix (number = helpers needed):

| Station | Sat morning | Sat afternoon | Sun morning |
| --- | --- | --- | --- |
| Bar | 4 | 6 | 2 |
| Bicycle parking | 2 | 2 |  |
| Cash desk |  | 3 | 3 |

**Reserve** (`max`) is not part of the first version and will be added later if needed. Until then, `required` is the only number per station and slot, and it is mandatory.

## Sign-up and Springer

A helper has exactly one sign-up per slot, either at a station or as Springer (floater).

- **Springer is a built-in station** in every slot: always present, without a capacity limit, neither creatable nor deletable by managers. If a helper picks a slot and all stations are full, they pick Springer. The Springer list per slot results from the sign-ups.
- **No implicit Springer.** A helper first picks a slot and then signs up in that slot at exactly one station or as Springer. A sign-up without a station does not exist, and neither does an "unassigned" state within a slot. "Not signed up" is therefore not a state of a sign-up, but the list of event members who have no sign-up in a slot (including anyone who has never picked a slot). Managers see this list per slot and can send a reminder from it at any time.
- **No waiting list.** If a station is full, the sign-up fails; the app offers other stations in the same slot or Springer.
- **No overlap**: A helper can never be signed up for two slots whose times overlap. This applies to self sign-up and manager assignment. The UI should detect overlaps beforehand, but the server is authoritative: it rejects the sign-up and names the conflicting slot in the error message (name, time, station). The capacity and overlap checks run in the same transaction, so that two simultaneous sign-ups do not give away the last place twice.
- **Changes by helpers**: Helpers can change or withdraw their sign-up themselves until the slot begins, even if a manager assigned them. From slot start this is locked; the server checks it by the start time, not the app.
- **Manager interventions** are possible at any time, also in running and past slots: remove helpers, sign others up, put a Springer on a station. The overlap rule still applies; if the helper is signed up elsewhere, they must be removed there first. Exceeding a staffing number is possible with confirmation. Affected helpers receive a message.
- **Understaffing**: If the staffing of a station in a slot falls below `required`, all managers are informed once (station, slot, how many are missing, who dropped out, how many Springer are available in that slot). Further cancellations at an already understaffed station trigger no new message.
- **Change log**: Every change to sign-ups is stored with time and author (the helper themselves or a manager).

Out of scope: The role "additional helper at a station" (in addition to the mandatory staffing) is earmarked for later.

## Messaging

Messages are single notices without a reply chain; a reply is a new message.

- **Directions**: Managers send to a target group (one station, everyone of a day, everyone). Helpers send to the managers or to their own station, but only if they are signed up there in the current or upcoming slot ("Detour in the city centre, arriving 10 minutes late").
- **Context fields** on every message, all optional: sender, station, slot. The app mostly fills them itself (the helper's station and slot). For managers, the target type (station, day, everyone) is added.
- **Recipient entries**: Each recipient has their own entry with a read status, which gives unread counters and individual hiding.
- **Filters**: Managers and helpers filter the inbox by sender, station, slot and unread/read; managers additionally by target type and in the event's log.
- **Delivery**: Entry in the app's inbox plus web push. Email only for important cases (assignment or removal by a manager, reminders) and as a daily summary for managers, not per cancellation.
- **Moderation**: Managers can delete individual messages. All messages belong to the event and are removed after the deletion period.

Web push runs through the push service of the browser or operating system vendor; the content is encrypted. On the iPhone, push works only with a PWA installed on the home screen, and the permission must be requested in the app. The invitation email explains this briefly. Important notifications are therefore always also in the inbox.

**Push is essential during the event.** Proposal for safeguarding it: Helpers enable push at first login and can send themselves a test message at any time. Managers see per helper whether push is active and can write to helpers without active push by email. Urgent notifications are additionally always in the inbox. Before the first real event, pushes are tested in the beta on several iPhones and Android devices.

## UI and UX

The UI is clean and functional, and usability takes priority over looks.

- **Mobile first, desktop for planning**: Development starts with the smartphone. The large planning and administration functions (slots, stations, staffing matrix, manager overviews) must also look good and be easy to use on a laptop. Typical flow: planning on the laptop, monitoring during the event on the smartphone.
- **Accessibility deliberately leaner**: Screen reader support is not a goal, because blind helpers are hardly to be expected. Contrast and font sizes are respected.
- **Proposal for minimum values**: Contrast at least 4.5 to 1 for text (WCAG AA), body text not smaller than 16 pixels, tap targets at least 44 pixels high. This helps in daily use more than in any audit: outdoors in the sun, with wet or gloved hands, it decides legibility.
- **Flow for helpers**: The helper signs in to the app, picks a day and sees the available slots of that day. They pick a slot and sign up there at a station or as Springer. The start page can additionally show "Today" and the next own slot with station and place.
- **Proposal for the staffing matrix**: On the laptop it is a table of stations and slots. On the smartphone it becomes a list per slot with actual and target staffing per station, because a wide matrix is not readable there.
- **Date and time must simply work**: Date inputs with and without time are central in the app, especially when managers create slots. All times are 24-hour times in German format, there is no AM/PM.
- **Slot input for managers (draft, still being thought through)**: The day is picked from the days of the event (with the setup and teardown days before and after), and the time is typed ("14:30" or "1430"). If the end lies before the start, the next day is suggested. Shortcuts for the duration (plus 30 minutes, plus 1 hour, plus 4 hours), the last used day stays preselected for the next slot, and slots can be copied to other days. A preview shows duration and phase (setup, event, teardown). This is not an input for helpers.

## Login and sessions

Sign-in works without a password via the email address; the address is the identity.

- **Code as the main path**: The email contains a 6-digit code and a link. The helper installs the PWA, opens it and enters their address and the code. This is necessary because an installed PWA on the iPhone has its own storage, separate from Safari: a link opened in the browser does not sign in the app. The link remains as a supplement for everyone who works in the browser.
- **Security of the codes**: valid for a few minutes, single use, locked after a few failed attempts. Link tracking in mail sending is off.
- **Session**: server-side, valid for 30 days from the last interaction and extended on every use (the timestamp is updated at most hourly). A received push message does not count as an interaction. After that, the helper requests a new code themselves.
- **Ending sessions**: Managers can end individual sessions, for example for a lost phone.
- **Names**: Managers enter only email addresses. The helper enters their own name at first login; until then, the manager views show the address.
- **No OAuth/OpenID Connect**: Signing in with Google or Apple would route every login through third parties, not every helper has such an account, and an own identity provider only pays off with several applications sharing a login.
- **Possible later**: Passkeys as an optional second sign-in method. For this, the data model stores several sign-in methods per person (table `credential`).

## Privacy and helper pool

Personal data of an event is deleted automatically after archiving; only those who explicitly consent remain in a pool of the owner.

- **Deletion period**: When the owner archives an event, all personal data is deleted after a fixed period (proposal: 30 days), i.e. sign-ups, messages, sessions and helper data. Only anonymous statistics remain (number of slots, helpers, staffing level).
- **Deleting your own account**: Helpers can delete their account at any time.
- **Helper pool with consent**: In the helper profile and in the invitation email there is a checkbox "I would like to be asked again next year", off by default. Only those who consented remain in a pool of the owner with email address and name. From the pool, the owner can choose "invite last year's helpers" in the next event; the invitation contains a link to opt out.
- **Withdrawal and maximum duration**: Consent can be withdrawn at any time, and the entry is then deleted immediately. The pool has a maximum duration of 24 months after the last event; after that the entry is removed automatically.
- **Controller**: The pool belongs to the owner who created the event, not to the platform. Last year's managers have no access unless explicitly wanted. For the beta's privacy policy, this should be clarified with someone who knows GDPR.

## Data model

Every event-related table carries the event ID, so that data of different events stays strictly separated and every query filters by event.

| Table | Important fields | Rules |
| --- | --- | --- |
| `owner_allowlist` | email | only these addresses may create events (beta) |
| `person` | email, name (empty until first login) | email unique |
| `credential` | person, kind (email code, later passkey) | several methods per person possible |
| `session` | person, last active | 30 days after last interaction; can be ended by managers |
| `event` | owner, name, start, end, status | status `concept`, `ongoing`, `archived` |
| `membership` | event, person, manager flag, owner flag | unique per event and person; every member is a helper, manager and owner are additional flags |
| `slot` | event, name, start, end | end after start; phase is derived, not stored |
| `station` | event, name, location description (text), kind (normal or Springer) | exactly one Springer station is created automatically per event |
| `station_slot` | station, slot, `required` | unique per station and slot; `required` mandatory; does not exist for Springer |
| `assignment` | event, slot, person, station, time range (copy of the slot) | unique per person and slot; no overlap (exclusion constraint if `btree_gist` is available); capacity checked against `required` in a transaction with a row lock on `station_slot` |
| `assignment_log` | assignment, action, time, author | every change is logged |
| `message` | event, sender, target type, station, slot, text, time | station and slot optional |
| `message_recipient` | message, person, read at, hidden | one entry per recipient |
| `push_subscription` | person, device, endpoint and keys | one entry per device |
| `helper_pool` | owner, email, name, consent at, last participation | only with consent; deleted after 24 months |

## Architecture

The technical structure is in its own document, [Architecture – Helper Planning (Beta)](./ARCHITECTURE.md): a modular monolith in one Nuxt process, the API separated by role (helper, manager, owner, platform), sessions with their own token, an event bus between the domain modules and a module for background jobs.

## Hosting and stack

The app runs as one Node process with the PostgreSQL database provided by Uberspace; the classic Strato PHP package is ruled out, because it cannot run a persistent process.

| Component | Decision | Note |
| --- | --- | --- |
| Hosting | Uberspace (6 €, 9 € or 12 € per month as desired, as stated) | Node processes, IPs anonymised in logs; a move to a VPS (Hetzner, netcup, approx. 4–6 €) is possible later without rework |
| Framework | Nuxt (Vue 3, TypeScript) with Nitro as API layer | sessions, role checks and routes in the same project |
| Database | PostgreSQL (from Uberspace) | real concurrency for the capacity check (row locks) and time ranges with exclusion constraints for overlaps; locally in a container, tests with PGlite or a test container; driver `pg` (node-postgres, because of per-query type parsers) and version to be checked against Uberspace before the start; `btree_gist` still to be checked |
| Data access | Drizzle ORM with `drizzle-kit` for SQL migrations | schema in TypeScript, migrations as checked-in SQL files; `FOR UPDATE` and exclusion constraints as raw SQL if necessary |
| PWA | Vite PWA plugin in `injectManifest` mode | own service worker with push handler; offline only shows the last loaded state, no writing without network |
| Push | `web-push` with VAPID keys | subscription per device |
| Email | SMTP from Uberspace, behind an own interface | alternatives see "Alternatives for mail sending" (Brevo, Mailjet, Scaleway TEM); link tracking off |
| Language | German, i18n structure from the start | French later only through translation files |

The Uberspace SMTP allows at most 60 mails per hour per account and at most 25 MB per mail. An invitation wave to 300 helpers therefore takes about five hours, and login codes share the same limit with invitations, reminders and manager mails. How mails are sent under this limit (priority for login codes, a second sending path such as Brevo, email only for important things) is still to be decided. Two things to clarify before the start: the consequences of this limit and the deliverability of the login mails with SPF, DKIM and DMARC, tested at Gmail, Outlook and GMX/web.de. Invitations run through a small queue with a rate limit, so that an invitation wave to several hundred helpers does not break a limit.

### Alternatives for mail sending

Not decided. The information comes from search results and third-party sites (as of November 2026) and has not been checked on the providers' own pages; before deciding, read prices, limits and the data processing agreement there. All three offer SMTP relay, and all need SPF, DKIM and DMARC on our domain.

| | Brevo (France) | Mailjet (Sinch) | Scaleway TEM (France) |
| --- | --- | --- | --- |
| Free | 300 mails per day, 9,000 per month; the limit applies to all mails together; on the free plan, mails carry the Brevo logo according to one source | 200 mails per day, 6,000 per month | 300 mails once per organisation |
| Beyond that | Starter from $9 per month, no daily limit according to one source | Starter $9 per month for 8,000 mails, no daily limit | €0.25 per 1,000 mails, no subscription; a new project starts with 10,000 mails per month, more after a support request with a verified payment method and identity |
| Privacy | Hosting in France and Germany (OVH) and Belgium (Google Cloud); data processing agreement is part of the terms; sub-processors outside the EU possible (e.g. Cloudflare) | Data according to Mailjet in Frankfurt and Belgium on Google Cloud; data processing agreement available; standard contractual clauses for third countries; criticism because of the US hyperscaler (CLOUD Act) | Location and data processing agreement not checked |

Consequences for us:

- On the free plan, Brevo and Mailjet are enough for login codes, but an invitation wave to 300 helpers blows the daily limit and crowds out the codes.
- According to the sources, Scaleway has no daily limit and costs about 8 cents for 300 mails, but needs a verified account.
- Something may also be possible with the Uberspace SMTP itself (raising the limit on request); support will be asked.

Rejected: Login codes via an SMS gateway instead of mail. Against it: helpers are invited only by email address and we do not have their phone number at all; it would have to be collected additionally (more personal data, another third-party provider, cost per SMS). This changes the identity (the email address), and the code would have to go to an unknown number before the first login.

## Open points and order

Three questions are not yet decided or not verified.

- [ ] **Send limit of the Uberspace SMTP (60 mails per hour and account)**: Decide the sending strategy (priority for login codes, possibly a second sending path for invitations) and test the deliverability of the login mails. Also clarify how the background jobs (mail queue, deletion run) run on Uberspace: as a persistent worker or via cron job.
- [ ] **PostgreSQL on Uberspace**: Check version, access and the extension `btree_gist` (overlap constraint), and the RAM and CPU limits of the account that Node and the database share.
- [ ] **Privacy**: Clarify responsibility for the helper pool and the beta's privacy policy with someone who knows GDPR.

Proposed order of implementation:

1. Data model and validation rules (slots, overlap, capacity as a transaction)
2. Login by email code, sessions and roles, allowlist for owners
3. Manager area: event, slots, stations, staffing matrix
4. Helper area: pick slot, sign up, Springer, day overview; manager interventions and change log
5. Messaging, inbox and web push; notification on understaffing
6. Archiving, deletion run and helper pool; backup of the database (`pg_dump`); the Uberspace backup runs only daily, so take an extra dump of your own before the event

Earmarked for later: limit of active events per owner (after the beta), optional reserve above the mandatory staffing (max), additional helper at a station, optional button "Springer for all open slots", OpenStreetMap links on stations, passkeys, French, time zones per event.
