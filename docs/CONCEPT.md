# Festival Planner – Concept

[Deutsche Version](./CONCEPT.de.md)

## Goals

Replaces Excel lists and WhatsApp groups for events with many helpers (first: a bike festival in Freiburg).

- **Managers** plan slots, stations and staffing and see where helpers are missing.
- **Helpers** sign up themselves, see their day and get messages (installable PWA, web push).
- **No tracking, no ads**: no analytics, third-party maps or fonts, no personal IPs in logs, data stays in the EU.
- **Cheap**: one Node process with PostgreSQL on Uberspace, mail via its SMTP.

Beta frame: multi-tenant model (event ID in every table). Only people on an allowlist (kept by the platform admin) may create events; no limit on active events per owner until after the beta. The allowlist can later become open registration with a rate limit. UI is German only, with an i18n structure.

## Roles

Platform admin applies to the whole installation, the other roles per event; a person can have different roles in different events.

| Role | Applies to | May |
| --- | --- | --- |
| Platform admin | platform | maintain the owner allowlist |
| Owner | one event | create, archive, delete the event; everything a manager may; use the helper pool |
| Manager | one event | change event data, slots, stations, staffing; manage manager and helper emails; reassign or remove helpers any time; send messages; end sessions |
| Helper | one event | sign up, change, sign out (until slot start); inbox; messages to managers or own station |

The owner is always a manager, and every manager is also a helper: they can sign up like anyone else and count as a floater or as a helper of their station, with no exception for the "not signed up" list and reminders. Managers and helpers are invited by email address and sign in without a password.

## Event and slots

An event has only a start and an end; everything else is slots.

- **Slot**: name, start, end. Managers create slots any time (before, during, after the event).
- **Phase is a derived label**: starts before event start = *setup* (Aufbau), ends after event end = *teardown* (Abbau), otherwise *event*. Moving event start/end only changes labels.
- **Validation**: only that end is after start. No maximum length; the manager is responsible.
- **Time zone**: fixed Europe/Berlin (one constant). Stored as UTC in `timestamptz` (never plain `timestamp`), displayed in event time; zones can be added later without migration.

**Event status** (stored):

| Status | Meaning |
| --- | --- |
| `concept` | managers set up slots, stations, staffing; helpers can be invited but see no sign-up yet |
| `ongoing` | open for helpers: sign-up, change, sign-out until slot start |
| `archived` | read-only; deletion period runs; only the owner triggers this |

`ongoing` means "open for helpers", not "the event is running"; that is derived from start and end. `ongoing` → `concept` is only possible while there are no sign-ups.

## Stations and staffing

The number of helpers needed depends on station **and** slot.

- **Station**: belongs to the event, has a name and an optional free-text location ("North entrance"). OpenStreetMap links come later; no embedded map tiles (they would leak helper IPs).
- **Staffing** (`station_slot`): how many helpers a station needs in a slot. `required` is mandatory; an empty cell means the station is not staffed in that slot and nobody can sign up there. No default value; entered per cell.
- **Matrix shortcuts**: fill a row (one number for a station across slots), copy a slot's staffing to other slots.
- **Changes in operation**: if the number drops below the sign-ups, nobody is removed; the cell shows as overstaffed and the manager decides.

| Station | Sat morning | Sat afternoon | Sun morning |
| --- | --- | --- | --- |
| Bar | 4 | 6 | 2 |
| Bicycle parking | 2 | 2 |  |
| Cash desk |  | 3 | 3 |

Reserve (`max`) comes later; until then `required` is the only number.

## Sign-up and floater

A helper has exactly one sign-up per slot: at a station or as a floater.

- **Floater is a built-in station** in every slot: always present, no capacity limit, not creatable or deletable by managers. If all stations are full, the helper picks the floater station.
- **No implicit floater, no unassigned state.** The helper picks a slot, then exactly one station or floater. "Not signed up" is the list of event members without a sign-up in a slot (including those who never picked one); managers see it per slot and can send reminders from it.
- **No waiting list.** A full station rejects the sign-up; the app offers other stations in the slot or the floater station.
- **No overlap**: never two overlapping slots per helper, for self sign-up and manager assignment. The UI should warn beforehand, but the server decides: it rejects and names the conflicting slot (name, time, station). Capacity and overlap checks run in one transaction.
- **Helper changes** until slot start only (also for manager-assigned sign-ups); the server checks the start time.
- **Manager interventions** any time, also in running and past slots: remove, sign up others, put a floater on a station. The overlap rule still applies (remove the helper elsewhere first). Exceeding a staffing number needs confirmation. Affected helpers get a message.
- **Understaffing**: when a station falls below `required`, all managers are told once (station, slot, how many missing, who dropped out, floater available). Further cancellations at that station send nothing new.
- **Change log**: every change is stored with time and author (helper or manager).

Later: role "additional helper at a station" beyond the mandatory staffing.

Later: **check-in**. While a slot runs, a helper signed up at a station can check in in the app, and a floater who signed up to a station can too. Fellow helpers of that station and managers (station overview) then see them as present, so the overview can show "5 planned, 4 present". Check-in and check-out work only while the slot is active (`start <= now <= end`): no early check-in, late check-in is fine, nothing after the slot ends. Checking out covers illness or being needed elsewhere. Sketch: check-in/out timestamps on the assignment, checked by the server against the slot's time range. Notifications split by phase: the understaffing notice matters while planning; while a slot is active, a check-out (and a missing check-in) is what managers need to see. Still to decide: a grace period of about 30 minutes before the slot start in which check-in is already allowed (to be discussed with the organisers), whether a manager can check someone in or out, and whether presence stays in the change log after archiving.

## Messaging

Single messages without reply chain; a reply is a new message.

- **Directions**: managers send to a group (one station, a day, everyone). Helpers send to the managers or to their own station, only if signed up there in the current or next slot.
- **Context fields** (all optional): sender, station, slot, filled by the app; managers add target type.
- **Recipient entries**: one per recipient with read status (unread counters, individual hiding).
- **Filters**: by sender, station, slot, unread/read; managers also by target type and in the event log.
- **Delivery**: app inbox plus web push. Email only for important cases (assignment or removal by a manager, reminders) and as a daily manager digest, not per cancellation.
- **Moderation**: managers can delete messages. Messages belong to the event and go with the deletion period.

Web push goes through the OS/browser vendor's push service (encrypted). On the iPhone it works only for a PWA on the home screen, with permission requested in the app; the invitation mail explains this. Important notices are always also in the inbox.

**Push is essential during the event.** Helpers enable push at first login and can send themselves a test message. Managers see per helper whether push is active and can email those without. Urgent notices are always in the inbox. Before the first real event, test pushes in the beta on several iPhones and Android devices.

## UI and UX

Clean and functional; usability before looks.

- **Mobile first, desktop for planning**: planning on the laptop, monitoring during the event on the phone. Planning screens (slots, stations, matrix, overviews) must work well on a laptop too.
- **Lean accessibility**: no screen reader goal. Minimums: text contrast 4.5:1 (WCAG AA), body text at least 16 px, tap targets at least 44 px (outdoors, sun, wet or gloved hands).
- **Helper flow**: sign in, pick a day, see its slots, pick a slot, pick a station or floater. The start page can show "Today" and the next own slot with station and place.
- **Staffing matrix**: table of stations × slots on the laptop; on the phone a list per slot with actual/target staffing per station.
- **Date and time**: one central component for date, time and date-time. 24-hour German format, no AM/PM.
- **Manager slot input (draft, still open)**: day picked from the event days (plus setup/teardown days), time typed ("14:30" or "1430"); end before start suggests the next day; duration shortcuts (+30 min, +1 h, +4 h); last used day stays preselected; copy slots to other days; preview of duration and phase. Not for helpers.

## Login and sessions

Passwordless via email address, which is the identity.

- **Code as main path**: mail with a 6-digit code and a link. The helper installs the PWA, opens it, enters address and code (an installed iPhone PWA has storage separate from Safari, so a link opened in the browser does not sign in the app). The link is a supplement for browser users.
- **Codes**: valid a few minutes, single use, locked after a few failed attempts. Mail link tracking off.
- **Session**: server-side, 30 days from the last interaction (timestamp updated at most hourly); a received push is not an interaction. Then the helper requests a new code.
- **Managers can end single sessions** (e.g. lost phone).
- **Names**: managers enter only emails; helpers enter their name at first login (until then the address is shown).
- **No OAuth/OpenID Connect**: it would route every login through third parties, not everyone has such an account, and an own identity provider only pays off with several apps.
- **Later**: passkeys as optional second method (table `credential` allows several methods per person).

## Privacy and helper pool

Personal data is deleted automatically after archiving; only people who explicitly consent stay in an owner's pool.

- **Deletion period**: after the owner archives, all personal data (sign-ups, messages, sessions, helper data) is deleted after a fixed period (proposal: 30 days). Only anonymous statistics remain (slots, helpers, staffing level).
- **Helpers can delete their account** any time.
- **Pool with consent**: checkbox "ask me again next year" in profile and invitation mail, off by default. Only consenting people stay with email and name; the owner can "invite last year's helpers" (invitation has an opt-out link). Withdrawal deletes the entry immediately; maximum 24 months after the last event.
- **Controller**: the pool belongs to the owner who created the event, not the platform; last year's managers have no access unless wanted. Clarify with someone who knows GDPR before the beta's privacy policy.

## Data model

Every event-related table carries the event ID and every query filters by it.

| Table | Fields | Rules |
| --- | --- | --- |
| `owner_allowlist` | email | only these may create events (beta) |
| `person` | email, name (empty until first login) | email unique |
| `credential` | person, kind (email code, later passkey) | several per person |
| `session` | person, last active | 30 days after last interaction; managers can end |
| `event` | owner, name, start, end, status | `concept`, `ongoing`, `archived` |
| `membership` | event, person, manager flag, owner flag | unique per event and person; every member is a helper |
| `slot` | event, name, start, end | end after start; phase derived, not stored |
| `station` | event, name, location, kind (normal/floater) | one floater station per event, created automatically |
| `station_slot` | station, slot, `required` | unique per pair; `required` mandatory; none for floater |
| `assignment` | event, slot, person, station, time range (copy of slot) | unique per person and slot; no overlap (exclusion constraint if `btree_gist`); capacity checked in a transaction with row lock on `station_slot` |
| `assignment_log` | assignment, action, time, author | every change logged |
| `message` | event, sender, target type, station, slot, text, time | station, slot optional |
| `message_recipient` | message, person, read at, hidden | one per recipient |
| `push_subscription` | person, device, endpoint, keys | one per device |
| `helper_pool` | owner, email, name, consent at, last participation | only with consent; deleted after 24 months |

See [Architecture](./ARCHITECTURE.md) for the technical structure.

## Hosting and stack

One Node process with the PostgreSQL database from Uberspace (the Strato PHP package is out: no persistent process).

The project is licensed under GPL-3.0-or-later, see [LICENSE](../LICENSE).

| Component | Decision | Note |
| --- | --- | --- |
| Hosting | Uberspace (6/9/12 € per month, as stated) | Node processes, IPs anonymised in logs; VPS (Hetzner, netcup, ~4–6 €) possible later |
| Framework | Nuxt (Vue 3, TypeScript), Nitro as API | sessions, role checks, routes in one project |
| Database | PostgreSQL (Uberspace) | row locks for the capacity check, exclusion constraints for overlaps; local in a container, tests on PGlite or a test container; Uberspace 8 offers PostgreSQL 18, so develop against 18; check `btree_gist` on Uberspace |
| Data access | Drizzle ORM, `drizzle-kit` SQL migrations, driver `pg` (per-query type parsers) | `FOR UPDATE` and exclusion constraints as raw SQL if needed |
| PWA | Vite PWA plugin, `injectManifest` | own service worker with push handler; offline shows last state only, no offline writes |
| Push | `web-push`, VAPID | subscription per device |
| Email | Uberspace SMTP behind an own interface | alternatives below; link tracking off |
| Language | German, i18n from the start | French later via translation files |

**Mail limit**: Uberspace SMTP allows 60 mails per hour per account, 25 MB per mail. An invitation wave to 300 helpers takes about 5 hours, and login codes share the limit with invitations, reminders and manager mails. Invitations go through a queue with rate limit. Strategy still open (priority for login codes, second sending path, email only for important things); also test deliverability (SPF, DKIM, DMARC) at Gmail, Outlook, GMX/web.de.

### Alternatives for mail sending

Undecided. Figures from search results and third-party sites (November 2026), not verified on the providers' pages; check prices, limits and the data processing agreement first. All offer SMTP relay and need SPF/DKIM/DMARC on our domain.

| | Brevo (FR) | Mailjet (Sinch) | Scaleway TEM (FR) |
| --- | --- | --- | --- |
| Free | 300/day, 9,000/month, all mail counts; Brevo logo on free plan (one source) | 200/day, 6,000/month | 300 mails once per organisation |
| Beyond | Starter from $9/month, no daily limit (one source) | $9/month for 8,000, no daily limit | €0.25 per 1,000; new project capped at 10,000/month, raised on request after payment and identity check |
| Privacy | FR/DE (OVH), BE (Google Cloud); DPA in the terms; non-EU sub-processors possible (e.g. Cloudflare) | Frankfurt and Belgium on Google Cloud; DPA; SCCs; CLOUD Act criticism | location and DPA not checked |

- Free Brevo/Mailjet cover login codes, but an invitation wave to 300 helpers exhausts the daily limit and crowds out codes.
- Scaleway has no daily limit in the sources and costs ~8 cents for 300 mails, but needs a verified account.
- Uberspace may raise the limit on request; support will be asked.
- Rejected: login codes by SMS gateway. We invite by email and have no phone numbers; collecting them means more personal data, another third party, cost per SMS, and a changed identity.

## Open points and order

- [ ] **Uberspace SMTP limit (60/hour)**: decide the sending strategy, test deliverability, and settle how background jobs (mail queue, deletion run) run: persistent worker or cron.
- [ ] **PostgreSQL on Uberspace**: check version, access, `btree_gist`, and the RAM/CPU limits Node and the database share.
- [ ] **Privacy**: clarify pool responsibility and the beta privacy policy with a GDPR-savvy person.

Order of implementation:

1. Data model and validation rules (slots, overlap, capacity as a transaction)
2. Login by email code, sessions, roles, owner allowlist
3. Manager area: event, slots, stations, staffing matrix
4. Helper area: pick slot, sign up, floater, day overview; manager interventions and change log
5. Messaging, inbox, web push; understaffing notice
6. Archiving, deletion run, helper pool; `pg_dump` backup (Uberspace backs up only daily, so take an extra dump before the event)

Later: active-event limit per owner, reserve (`max`), additional helper at a station, check-in, button "Assign floater to all open slots", OpenStreetMap links, passkeys, French, time zones per event.
