# Festival Planner – Concept

## Goals

Replaces Excel lists and WhatsApp groups for events with many helpers (first: a bike festival in Freiburg).

- **Managers** plan stations and shifts and see where helpers are missing.
- **Helpers** sign up themselves, see their day and get messages (installable PWA, web push).
- **No tracking, no ads**: no analytics, third-party maps or fonts, no personal IPs in logs, data stays in the EU.
- **Cheap**: one Node process with PostgreSQL on Uberspace, mail via its SMTP.

Beta frame: multi-tenant model (event ID in every table). Only people on an allowlist (kept by the platform admin) may create events; no limit on active events per owner until after the beta. The allowlist can later become open registration with a rate limit. UI is German and English from the start, more languages later via translation files.

## Roles

Platform admin applies to the whole installation, the other roles per event; a person can have different roles in different events.

| Role | Applies to | May |
| --- | --- | --- |
| Platform admin | platform | maintain the owner allowlist |
| Owner | one event | create, archive, delete the event; everything a manager may; use the helper pool |
| Manager | one event | change event data, stations, shifts; manage manager and helper emails; reassign or remove helpers any time; send messages; end sessions; release a locked login of a member |
| Helper | one event | sign up, change, sign out (until shift start); inbox; messages to managers or own station |

The owner is always a manager, and every manager is also a helper: they can sign up like anyone else, with no exception for the "not signed up" list and reminders. Managers and helpers are invited by email address and sign in without a password.

## Event and shifts

An event has only a start and an end; everything else is stations and shifts.

- **Shift**: station, start, end, capacity. It has no name of its own (shown as station plus time). Managers create shifts any time (before, during, after the event). Shifts of one station may overlap; the end is exclusive, so 9-11 and 11-13 touch without overlapping.
- **Phase is a derived label per shift**: starts before event start = *setup* (Aufbau), ends after event end = *teardown* (Abbau), otherwise *event*. Moving event start/end only changes labels.
- **Validation**: end after start, capacity at least 1, instants within 2000 to 2100. No maximum length; the manager is responsible. The end date is optional in the dialog (default: start date), so a shift may cross midnight; it is listed under its start day.
- **Time zone**: stored per event (`event.timezone`, IANA name, default Europe/Berlin). Times are stored as UTC in `timestamptz` (never plain `timestamp`) and shown in the event's zone; all time functions take the zone as a parameter. No UI field yet.

**Event status** (stored):

| Status | Meaning |
| --- | --- |
| `concept` | managers set up stations and shifts; helpers can be invited but see no sign-up yet |
| `ongoing` | open for helpers: sign-up, change, sign-out until shift start |
| `archived` | read-only; deletion period runs; only the owner triggers this |

`ongoing` means "open for helpers", not "the event is running"; that is derived from start and end. `ongoing` → `concept` is only possible while there are no sign-ups.

## Stations and shifts

A **station** says where or what, a **shift** says when and how many: a station, a start, an end and a capacity.

- **Station**: belongs to the event, has a name, an optional free-text location ("North entrance") and an optional description that helpers will see ("rubber boots needed"; helpers see it in the helper view). Managers create, edit and delete stations in the station list of the event. A station with sign-ups cannot be deleted; one without is deleted with its shifts. OpenStreetMap links come later; no embedded map tiles (they would leak helper IPs).
- **Shift capacity**: the number of helpers a shift takes, at least 1, entered per shift (no default). It is a hard maximum, see Sign-up.
- **"Wherever needed" helpers**: a station like "Springer" is an ordinary station with a capacity, created by managers when wanted. No special status, nothing is created automatically with the event.
- **Delete**: a shift with sign-ups cannot be deleted (refused with a message).

| Station | Shift | Capacity |
| --- | --- | --- |
| Bar | Sat 9:00-13:30 | 4 |
| Bar | Sat 13:30-18:00 | 6 |
| Bicycle parking | Sat 9:00-13:30 | 2 |
| Cash desk | Sun 9:00-13:30 | 3 |

Reserve (`max`) comes later; until then the capacity is the only number.

## Sign-up

A helper signs up for a shift; the shift belongs to one station.

- **No unassigned state.** "Not signed up" is the list of event members without a sign-up; managers can send reminders from it (later).
- **No waiting list.** A full shift rejects the sign-up; the app shows other shifts.
- **Capacity is a hard maximum**, also for managers: no confirmation override. Lowering the capacity below the current sign-ups is rejected with the current count.
- **No overlap**: never two overlapping shifts per helper, for self sign-up and manager assignment; touching ends (11:00 end, 11:00 start) are allowed. The UI should warn beforehand, but the server decides: it rejects and names the conflicting shift (station, time). Capacity and overlap checks run in one transaction.
- **Helper changes** until shift start only (also for manager-assigned sign-ups); the server checks the start time.
- **Manager interventions** any time, also in running and past shifts: remove, sign up others, move to another shift. The overlap rule still applies (remove the helper elsewhere first). Affected helpers get a message.
- **Change log**: every change is stored with time and author (helper or manager).

Later: role "additional helper at a station" beyond the capacity.

Later: **reminder mails** 5 and 1 day before a shift, and a **team mail** from the manager area.

Later: **check-in**. While a shift runs, a helper signed up at a station can check in in the app. Fellow helpers of that station and managers (station overview) then see them as present, so the overview can show "5 planned, 4 present". Check-in and check-out work only while the shift is active (`start <= now <= end`): no early check-in, late check-in is fine, nothing after the shift ends. Checking out covers illness or being needed elsewhere. Sketch: check-in/out timestamps on the assignment, checked by the server against the shift's time range. While a shift is active, a check-out (and a missing check-in) is what managers need to see. Still to decide: a grace period of about 30 minutes before the shift start in which check-in is already allowed (to be discussed with the organisers), whether a manager can check someone in or out, and whether presence stays in the change log after archiving.

## Messaging

Single messages without reply chain; a reply is a new message.

- **Directions**: managers send to a group (one station, a day, everyone). Helpers send to the managers or to their own station, only if signed up there in the current or next shift.
- **Context fields** (all optional): sender, station, shift, filled by the app; managers add target type.
- **Recipient entries**: one per recipient with read status (unread counters, individual hiding).
- **Filters**: by sender, station, shift, unread/read; managers also by target type and in the event log.
- **Delivery**: app inbox plus web push. Email only for important cases (assignment or removal by a manager, reminders) and as a daily manager digest, not per cancellation.
- **Moderation**: managers can delete messages. Messages belong to the event and go with the deletion period.

Web push goes through the OS/browser vendor's push service (encrypted). On the iPhone it works only for a PWA on the home screen, with permission requested in the app; the invitation mail explains this. Important notices are always also in the inbox.

**Push is essential during the event.** Helpers enable push at first login and can send themselves a test message. Managers see per helper whether push is active and can email those without. Urgent notices are always in the inbox. Before the first real event, test pushes in the beta on several iPhones and Android devices.

## UI and UX

Clean and functional; usability before looks.

- **Mobile first, desktop for planning**: planning on the laptop, monitoring during the event on the phone. Planning screens (stations, shifts, day overview) must work well on a laptop too.
- **Lean accessibility**: no screen reader goal. Minimums: text contrast 4.5:1 (WCAG AA), body text at least 16 px, tap targets at least 44 px (outdoors, sun, wet or gloved hands).
- **Helper view** (built, pages under `/helper`): "My shifts / Today" shows the next shift highlighted with station, place and description, a "Running now" label while a shift runs, the other upcoming shifts by day and past ones below; each shift lists its shift mates. The shifts page has a day strip and, per station, the shifts as cards with time, fill status as text ("2/3", and "Full" for a full shift) and one action: sign up, sign out or switch. A shift that overlaps one of your own shifts is grey: "Switch" moves your sign-up when exactly one of your shifts overlaps; with two or more the page asks you to sign out of those first (the server refuses overlaps in any case). A started shift has no action. Sign out takes effect at once, without confirmation. The fill status refreshes when the page opens, after each action and when the app comes back to the foreground; there is no polling. An event in `concept` shows only the notice that it is not open yet; an `archived` event shows its data without actions.
- **Start after login**: owners and managers of any event land on the manager area. Everyone else lands on the "My shifts" page of their event if they have exactly one event, otherwise on the list of their events. Managers also get the menu entry "My shifts" for the helper view.
- **Names**: everyone needs a name before their first own sign-up, managers included; an alias is fine, and the name form says so. The name can be changed any time under "My name" in the profile menu, which also shows a hint while no name is set. Shift mates see each other's names only within a shift they share, and only once they are signed up themselves; people without a name show as "Helper without name". Email addresses of other people are never shown to helpers. Managers may still assign people without a name.
- **Fill status**: every shift shows "signed up / capacity" (for example 2/3) as text, never by colour alone; managers see it in the day overview, helpers in the helper view.
- **Date and time**: one central component for date, time and date-time. 24-hour format in both languages, no AM/PM.
- **Look ("Terra")**: warm and earthy, soft shapes, no pure hues. Colours are raw and semantic CSS variables in `app/assets/css/base`: cream background `#faf6f0`, forest green `#4a7c59` as primary (darker `#3b6347` for links and text on cream), amber `#705c30` as accent, warm dark grey text `#2e3230`, corners 12 px, very soft shadows. System font for now; headings carry no style by default and get their look from `.h1` to `.h6` or the text size utilities (`.text-xl`); the design hints name Literata and Nunito Sans, which would have to be shipped from our own server (no external font hosts). The pictures in `docs/design` are rough hints for layout and mood, not specifications; this concept wins where they differ.
- **Terms in the UI** (code, docs and diagrams keep the internal names): shift is "shift" in English and "Schicht" in German; station is "station" and "Station". There is no term for a special helper type: managers may create a station named "Springer" like any other. Menus, buttons, mails and messages use these words.
- **Header and footer** (wireframes: [desktop](images/wireframe_layout_desktop.svg), [mobile](images/wireframe_layout_mobile.svg)). The header differs by state. Logged out (phone and desktop): "Festival Planner" and a login button. Logged in on the phone: menu button, "Festival Planner" with the event name below (tap to switch events), profile button. Logged in on the desktop: the menu entries of the role (helpers see fewer than managers), the title with the event name, profile button. The profile menu holds language, own name, push and sign out (the name is not shown in the footer). The header is fixed on the phone and on the desktop, respecting the safe areas of the installed PWA (`env(safe-area-inset-*)`). The footer carries the legal links (imprint, privacy notice, licenses page, Codeberg link, "freetimesthree software") at the end of every page, logged in or out; it is not fixed, so it takes no screen space on the phone. Logged in on the phone a slim fixed bottom bar (one row, 44 px targets) holds the links needed during the event: messages with an unread count, today (own shift) and, for managers, the live overview. The bottom bar is not shown on the desktop or when logged out.
- **Landing page** (public): explains what the app is, why it exists and how to get access. Access is requested by opening an issue on Codeberg (event name, rough date, rough number of helpers); the issue is public, so the page says to send the email address for the allowlist not in the issue but to the contact address of the imprint. No request form in the beta (the hurdle of a Codeberg account is accepted while the app is not promoted); an issue template can state this.
- **Languages**: German and English from the start, more later via translation files. The event owner chooses the supported languages when creating the event (built); every user picks one of them in the menu (still to build), stored on the person (`person.locale`). Mails go out in the recipient's language. Invitation mail templates are data with `{{placeholders}}` per kind and language, editable by managers per event later (the login-code mail is fixed). Imprint and privacy notice are authoritative in German.
- **Manager area (step 3, built so far)**: the Team page lists the members with role and login status and adds managers and helpers by address (one or a pasted list, address-book entries like `Name <address>` are reduced to the address, up to 1000 per request). Removing a helper with sign-ups asks first and deletes the sign-ups; a manager is first set back to helper. Each row shows the invitation status (waiting, sent, failed) with a "Send again" button for sent and failed ones; invitations go out by mail while the event is ongoing, and for a concept event when the owner opens it. `/manager` lists the person's events with status and role; allowlisted people can create an event (name, start and end date, optional start and end time, languages, default language). The event overview edits name, dates and languages, and the owner opens the event for helpers (`concept` to `ongoing`) or takes it back while there are no sign-ups. The day overview, shift dialog and station list below follow. What remains of the manager area: messages, the read-only change log and the settings page (archive, delete). Every refusal of the API shows as a plain message in the current language.
- **Event time model**: the event starts at 00:00 of the start day and ends at 24:00 of the end day (00:00 of the next day). The optional start and end time fields change that; an empty field keeps the default (a native time input cannot show 24:00). The phase of a shift is derived per shift against these times.
- **Event languages**: the owner picks one or both of German and English and one default when creating the event; the event overview edits them.
- **Day overview and shift dialog (managers)**: saving the event dates opens the day overview. A timeline strip on top lists the days ("Day N", with an Aufbau or Abbau marker) and selects one. It shows one day at a time: the stations that have a shift that day are the columns (stations without a shift that day are hidden), time runs vertically on a 15-minute grid, and overlapping shifts of one station sit side by side in lanes inside its column. Every shift shows station, time and fill status ("2/3", never colour only); setup and teardown shifts (and days) carry an Aufbau or Abbau pill. A shift that crosses midnight appears on its start day and reaches into the row after midnight. The previous and next day are reached by arrows (also on the phone, as 44 px buttons at the left and right edge, full screen height, which keeps clear of the iPhone back gesture); days before the event start are labelled Aufbau and days after the end Abbau, and at the first and last day the edge button becomes `+ Aufbau` or `+ Abbau`. On narrow screens one station column fills the screen and a swipe or the station buttons lead to the next station. "Add shift" opens a dialog (it closes on save and the day updates) with station, date, start time, end time and capacity; the end date is disabled (same as the start date) until "ends on a different day" is ticked. The add button at the bottom of a station column proposes the end of that station's previous shift as the start. A shift is edited and deleted in the same dialog; its station is fixed after creation (delete and recreate), times, end date and capacity are editable. Deleting is refused while the shift has sign-ups. There is no shift view and no matrix; copying a shift or a day is dropped for now and comes back later as its own item. Not for helpers.
- **Station list and planning flow (managers)**: the station list shows all stations of the event with name, location and description, and creates, edits and deletes them (deleting is refused while sign-ups exist; a station without sign-ups is deleted with its shifts). The planning flow is: create the event, create stations, add shifts to a day, open the event. The event overview has a primary next-step button (stations, then days and shifts) and a second row with the status-change buttons; "Edit" is secondary. Menu entries in this order: overview, stations, days and shifts.

## Login and sessions

Passwordless via email address, which is the identity.

- **Code as main path**: mail with an 8-character code and a link. The helper installs the PWA, opens it, enters address and code (an installed iPhone PWA has storage separate from Safari, so a link opened in the browser does not sign in the app). The link is a supplement for browser users and carries the same code (see Codes).
- **Codes**: 8 characters from Crockford Base32 (`0-9`, `A-Z` without `I L O U`, 40 bits), shown in two groups (`K7QM-4TXD`); input ignores case, spaces and hyphens and reads `O` as `0` and `I`/`L` as `1`. Valid 5 minutes, single use, locked after 5 failed attempts. Stored only as an HMAC hash with a server secret, bound to the address, unique per `(address, hash)` while kept (a collision draws a new code), deleted after about 24 hours. The code is always verified together with the address, never alone. The link holds address and code in the URL fragment (`#`, never sent to the server or logged); opening it does not use the code up, the page submits it with a POST, so mail scanners that prefetch links cannot spend it. Mail link tracking off.
- **Limits and answers**: at most 12 code requests per address and hour, a 60-second pause per address, 600 requests per IP and hour. A request within about 2 minutes of a still-valid code creates no new code and sends no mail. Every new code invalidates the earlier ones. At most 3 login mails per address and hour. Wrong or missing codes are also limited per IP (100 per hour; expired codes do not count). The per-IP values are generous because many people share one public IP (festival WiFi, mobile carrier NAT); the operator can override both through the environment. Entering an older code after a newer one counts as a failed attempt on the newest code. Only known addresses (a person, an allowlist entry or a platform admin) get a mail; all addresses get the same answer, after a fixed minimum time. Mails are sent asynchronously, so timing does not reveal who exists.
- **Login page** (built): it does not sign in on page load. It shows "Sign in as …" and posts only after a click, and removes the fragment from the address bar right after reading it, so scanners that run scripts cannot spend the code.
- **Public pages**: landing page, login, code entry, imprint, privacy notice and the licenses page are reachable without a session; every other page and API route needs one.
- **Session**: server-side, 30 days from the last interaction (timestamp updated at most hourly), but at most 90 days after the sign-in; a received push is not an interaction. Then the helper requests a new code.
- **Managers can end single sessions** (e.g. lost phone).
- **Names**: managers enter only emails. Everyone else enters a name before their first own sign-up (see Helper view under UI and UX).
- **No OAuth/OpenID Connect**: it would route every login through third parties, not everyone has such an account, and an own identity provider only pays off with several apps.
- **Later**: passkeys as optional second method (they add a `credential` table, so several methods per person are possible then).

## Mail

Login codes go out at once; invitations (and later mail) go through a queue that a separate worker process works off. The structure (providers in priority order, budgets, sender addresses, code reserve, optional login-code cap) is in `config/mail.json` (development: `config/mail.dev.json`, selected by `MAIL_CONFIG`). Only secrets, the SMTP URLs, stay in `.env`, referenced there by variable name. A provider whose sender addresses are separate mailboxes (Uberspace) names a second login for invitations (`smtpUrlEnvInvitations`); each mail kind then logs in with the account of its own sender address.

- **Router** (`messaging`): sends over the first provider with free budget and moves on when a send fails. Budgets per provider per second, hour and day. A share of each hourly budget (`codeReservePercent`, 20 %) is kept for login codes. Login codes never wait: with no budget left, the user gets "try again later". Queued mail waits for the next free slot.
- **Login-code cap**: `loginCodesPerHour` limits login mails over all addresses per hour. It is optional; absent means no cap. Set it once Uberspace sends login codes.
- **Budget log** `mail_send`: one row per provider attempt (provider, priority, time, outcome `reserved`, `sent` or `failed`), with no address and no text. The app and the worker count against the same rows, so budgets hold across processes. Rows are deleted after 2 days.
- **Outbox** `mail_outbox`: queued mail with address and text, written in the transaction of the change that causes it, so a rolled-back change sends nothing. The worker retries with backoff (1, 5, 30 and 120 minutes) and marks a row `failed` after five attempts. Sent rows are deleted after 7 days, failed rows after 30.
- **Worker**: a separate process (`server/worker/main.ts`) that works off the outbox and runs its retention. See [Architecture](./ARCHITECTURE.md).
- **Senders**: one address for login codes and one for invitations (both on `fest-plan.eu`), so invitation mail does not touch the reputation of codes.
- **Invitations**: when a manager adds people to an `ongoing` event, each new person gets one invitation in the same transaction. In `concept` nothing is sent; opening the event (`concept` to `ongoing`) queues the invitations of all members not yet invited. The owner is never invited. Each event and person gets at most one invitation, stored in `event_invitation` (state `queued`, `sent` or `failed`) and kept apart from the membership. Removing and re-adding a person, undo, and promotion to manager send nothing new. "Send again" on the Team page sends it once more (at most once a minute per person; not in `concept` or `archived`).
- **Invitation content**: event name, dates, role, a link to the sign-in page with the address in the URL fragment (no code), and a note on the code and on push on iPhone. Language: `person.locale`, else the event's default language. No name of the inviting manager.
- **Logs** contain no addresses, names or mail text.

## Privacy and helper pool

Personal data is deleted automatically after archiving; only people who explicitly consent stay in an owner's pool.

- **Names in shifts**: names are visible to the people on the same shift, only for shifts the viewer is signed up for. The privacy notice must say so.
- **Deletion period**: after the owner archives, all personal data (sign-ups, messages, sessions, helper data) is deleted after a fixed period (proposal: 30 days). Only anonymous statistics remain (shifts, helpers, fill level).
- **Helpers can delete their account** any time.
- **Pool with consent**: checkbox "ask me again next year" in profile and invitation mail, off by default. Only consenting people stay with email and name; the owner can "invite last year's helpers" (invitation has an opt-out link). Withdrawal deletes the entry immediately; maximum 24 months after the last event.
- **Logs**: contain no IP addresses, e-mail addresses or names.
- **Controller**: the pool belongs to the owner who created the event, not the platform; last year's managers have no access unless wanted. Clarify with someone who knows GDPR before the beta's privacy policy.

## Data model

Every event-related table carries the event ID and every query filters by it.

| Table | Fields | Rules |
| --- | --- | --- |
| `owner_allowlist` | email | only these may create events (beta) |
| `person` | email, name (empty until first login), locale (`de` or `en`, empty until chosen) | email unique |
| `login_code` | address, code hash, expires, attempts, consumed, invalidated | HMAC hash only, bound to the address; no foreign key (the person may not exist yet); deleted about 24 hours after expiry |
| `login_release` | actor, person, time | log of manual login releases; person empty for a network release; deleted with actor or person |
| `session` | person, token hash, created, last active | no IP or user agent; 30 days after last interaction; managers can end |
| `platform_admin` | email | created with `pnpm admin:add` |
| `event` | owner, name, start, end, timezone (IANA, default Europe/Berlin), status, `locales` (supported languages, at least one, default de and en), `default_locale` (one of `locales`, default de) | `concept`, `ongoing`, `archived` |
| `membership` | event, person, manager flag, owner flag | unique per event and person; every member is a helper |
| `station` | event, name, location, description | no kind: every station is ordinary |
| `shift` | event, station, start, end, capacity | end after start; capacity at least 1; composite foreign key (event, station); shifts of one station may overlap; phase derived, not stored |
| `assignment` | event, shift, person | unique per person and shift; composite foreign keys with the event ID; capacity checked in a transaction with row lock on the `shift` row; time range column and exclusion constraint (no overlap) come with `btree_gist` |
| `assignment_log` | event, shift, person, previous shift, action, author, time | no foreign key to the assignment, so it survives withdrawal and deletions; every change logged |
| `message` | event, sender, target type, station, shift, text, time | station, shift optional |
| `message_recipient` | message, person, read at, hidden | one per recipient |
| `push_subscription` | person, device, endpoint, keys | one per device |
| `mail_outbox` | kind, address, subject, text, locale, priority, status, attempts, next attempt, event, person | queued, sent or failed mail; sent rows deleted after 7 days, failed after 30 |
| `mail_send` | provider, priority, attempted at, outcome | budget log, no address or text; deleted after 2 days |
| `event_invitation` | event, person, invited at, state, outbox | one per event and person, kept when the membership ends |
| `helper_pool` | owner, email, name, consent at, last participation | only with consent; deleted after 24 months |

See [Architecture](./ARCHITECTURE.md) for the technical structure.

## Hosting and stack

One Node process with the PostgreSQL database from Uberspace (the Strato PHP package is out: no persistent process).

The project is licensed under GPL-3.0-or-later, see [LICENSE](../LICENSE).

| Component | Decision | Note |
| --- | --- | --- |
| Hosting | Undecided: Uberspace or Hetzner VPS, see [Hosting options](#hosting-options) | decided after the Uberspace spike (resource limits); the code stays host-neutral (`DATABASE_URL`, Docker locally) |
| Framework | Nuxt (Vue 3, TypeScript), Nitro as API | sessions, role checks, routes in one project |
| Database | PostgreSQL (Uberspace) | row locks for the capacity check, exclusion constraints for overlaps; local in a container, tests on PGlite or a test container; Uberspace 8 offers PostgreSQL 18, so develop against 18; `btree_gist` is not yet available on Uberspace (support, 11 Nov 2026: "will follow"), so overlap is first checked in the service |
| Data access | Drizzle ORM, `drizzle-kit` SQL migrations, driver `pg` (per-query type parsers) | `FOR UPDATE` and exclusion constraints as raw SQL if needed |
| PWA | Vite PWA plugin, `injectManifest` | own service worker with push handler; offline shows last state only, no offline writes |
| Push | `web-push`, VAPID | subscription per device |
| Email | Scaleway TEM (SMTP) as default, Uberspace SMTP as fallback, behind an own interface | provisional until the delivery test; sender domain `fest-plan.eu`; alternatives below; link tracking off |
| Language | German and English from the start (i18n) | more languages later via translation files |

**Mail limit**: Uberspace SMTP allows 60 mails per hour per account (1,440 per day), 25 MB per mail. Support confirmed on 11 Nov 2026 that paid accounts cannot get a higher limit; mails over the limit go out with a delay. An invitation wave to about 200 helpers takes about 3.5 hours, and login codes share the limit with invitations, reminders and manager mails. Invitations go through a queue with rate limit. Built as a **mail router** with a queue over several providers, see [Mail](#mail). Adding a provider is configuration plus an adapter, so the setup scales to the real event (summer 2027). Deliverability checks (SPF/DKIM/DMARC, inbox tests) are still open, see Open points. The UI still shows a plain "try again later" message when a send fails or the per-address limit hits, but no one-hour wait notice is planned.

### Hosting options

Figures from the providers as stated by the user (November 2026), not verified by us.

| | Uberspace 8 | Hetzner VPS (CX23) |
| --- | --- | --- |
| Price | 9 € per month (6/9/12 € as stated) | 5.99 € per month (0.0096 €/hour); backup service extra, from 1.098 € per month (as stated, price depends on the instance) |
| Resources | shared account limits for Node and PostgreSQL, size measured in the spike | 2 vCPU, 4 GB RAM, 40 GB disk, 20 TB traffic, all ours |
| PostgreSQL | 18, `btree_gist` announced, not yet available | own container, any extension |
| Operations | provider handles OS, TLS, daily backup | ours: OS updates, firewall, SSH keys, reverse proxy (e.g. Caddy), restart on crash, backups |
| Updates | app via supervisord, Node version via the provider | Node and Postgres as containers: minor Postgres update = new image; a **major** Postgres version needs `pg_upgrade` or dump/restore (the data directory is not compatible) |
| Backup | provider's daily backup | own `pg_dump` by cron to a second place (e.g. Storage Box) plus a tested restore; snapshots alone can be inconsistent |
| Mail | SMTP 60/hour | outgoing port 25 blocked for new accounts, relay needed either way |
| Availability | provider on call | ours, also during the event |

- The price gap (about 3 € per month) is not the reason to switch; control and effort are.
- Stay on Uberspace if the spike shows no bottleneck. Switch to the VPS if RAM/CPU limits or the missing extension get in the way.
- An hourly-billed test server costs cents: try Docker operation and backup/restore on it before deciding.

### Alternatives for mail sending

Undecided. Figures from search results and third-party sites (November 2026), not verified on the providers' pages; check prices, limits and the data processing agreement first. All offer SMTP relay and need SPF/DKIM/DMARC on our domain.

|         | Brevo (FR) | Mailjet (Sinch) | Scaleway TEM (FR) |
| ------- | ---------- | --- | --- |
| Free    | 300/day, 9,000/month, all mail counts; Brevo logo on free plan (one source) | 200/day, 6,000/month | 300 mails once per organisation |
| Beyond  | Starter from $9/month, no daily limit (one source) | $9/month for 8,000, no daily limit | €0.25 per 1,000; new project capped at 10,000/month, raised on request after payment and identity check |
| Privacy | FR/DE (OVH), BE (Google Cloud); DPA in the terms; non-EU sub-processors possible (e.g. Cloudflare) | Frankfurt and Belgium on Google Cloud; DPA; SCCs; CLOUD Act criticism | location and DPA not checked |

- Free Brevo/Mailjet cover login codes, but an invitation wave to about 200 helpers exhausts the daily limit and crowds out codes.
- Scaleway has no daily limit in the sources and costs ~8 cents for 300 mails, but needs a verified account.
- Uberspace will not raise the limit (support, 11 Nov 2026); hence the relay.
- Rejected: login codes by SMS gateway. We invite by email and have no phone numbers; collecting them means more personal data, another third party, cost per SMS, and a changed identity.

## Open points and order

- [x] **Background jobs**: decided: a separate worker process as a second service next to the app (built for the mail queue and its retention; a systemd user unit, see [Architecture](./ARCHITECTURE.md)). The other jobs (purge of codes and sessions) still run in the app process.
- [ ] **Mail relay**: SPF/DKIM/DMARC records are set (DMARC at `p=none`) and verified: SPF, DKIM and DMARC pass and align with `fest-plan.eu` on both routes, via Uberspace (received at Strato, inbox) and via Scaleway (received at Outlook, inbox, `compauth=pass`). Still open: delivery tests at Gmail and GMX/web.de; a check whether Scaleway treats invitation mails (for example to last year's helpers) as promotional, which may force those onto another route (the router supports that by configuration); tightening DMARC to `quarantine` after a few weeks without problems.
- [ ] **Hosting decision** (Uberspace vs. Hetzner VPS, see Hosting options) after the spike. **PostgreSQL on Uberspace**: check version and access, watch the Uberspace changelog for `btree_gist` (announced, not yet available), and the RAM/CPU limits Node and the database share.
- [ ] **Privacy**: clarify pool responsibility and the beta privacy policy with a GDPR-savvy person. The privacy notice must also say that names are visible to shift mates.
- [ ] **404 and error page**: the page for an unknown route should keep the app frame (at least the header, so people can navigate back or sign in) and say in plain German and English what happened; not built yet, to do together with the public pages (step 10) at the latest.

Order of implementation:

1. Data model and validation rules (shifts, overlap, capacity as a transaction): done
2. Login by email code, sessions, roles, owner allowlist: done
3. Manager area: event, stations, shifts: done (stations, day view with shift dialog, event overview)
4. Team page: list of members, add managers and helpers by address (also a pasted list of many addresses), login release; no mail yet: done
5. Mail: router over several providers, queue with priorities (login codes first), invitations: done (see [Mail](#mail)); deliverability checks open, see Open points
6. Helper area: pick shift, sign up, fill status, day overview: done (helper view, see UI and UX). Still open and separate: manager interventions in the UI, the "not signed up" list and the read-only change log view (`docs/FEEDBACK.md` 11)
7. Platform admin screens: owner allowlist, list of all events (name, dates, status, owner, no content); still to decide: whether an admin may join an event and how that is logged
8. Reminder mails (5 and 1 day before a shift), team mail
9. Messaging, inbox, web push (check Web Push on a few real iPhones and Android devices early, it decides whether a wrapper is needed)
10. Remaining public pages: landing page, imprint, privacy notice, language menu, bottom bar (start the privacy clarification early, it takes time)
11. Archiving, deletion run, helper pool; `pg_dump` backup (Uberspace backs up only daily, so take an extra dump before the event)
12. Distribution: either a wrapped app in the app stores (for example Capacitor) or an install guide for the web app (add to the home screen on iOS, install on Android); decide after the push test (step 9). iOS push works only for an installed web app and many helpers are not IT people, so the store route is likely; the developer accounts are also meant for further projects, and enrolling takes time (start early)

Small things (for example redesigning the day timeline, see `docs/FEEDBACK.md`) are done in between when they come up.

Later: active-event limit per owner, reserve (`max`), additional helper at a station, check-in, copy a shift or a day, OpenStreetMap links, passkeys, French, time zone field in the UI (column and function parameter exist).
