# Feedback and ideas

Collected from discussions and tests. Each item has a status (open, planned, done); update it when work starts or finishes. Nothing is decided unless marked; each open item needs a short planning round before it is built.

| # | Item | Status |
|---|---|---|
| 1 | Event saved: Edit secondary, primary button to Days and shifts | done (primary button leads to Stations, then Days and shifts) |
| 2 | Order: stations before shifts | done (UX guidance, not enforced) |
| 3 | Helper view: grey out other stations after a choice | done (overlapping shifts grey, switch or sign-out hint) |
| 4 | Helper view: all shifts full | done (fill status as text per shift, "Full" for full shifts) |
| 5 | Floater: maximum per shift | obsolete (shift model) |
| 6 | Helpers who cannot do a whole shift | open (discussion) |
| 7 | Team area: mail to helpers | open |
| 8 | Copy a shift or a day | open |
| 9 | Helper API and UI | done (`/api/helper` routes and the helper view, see `docs/CONCEPT.md`) |
| 10 | Reminder mails (5 and 1 day before a shift) | open |
| 12 | Nickname suggestion button in the name form | open (idea) |

Added in late Nov 2026.

## 1. Event saved: "Edit" secondary, primary button to "Days and shifts"
- After create/save the event page shows "Edit" as secondary button and next to it a primary button leading to "Days and shifts".
- Small UI change, no open question except: also shown on the event overview, or only right after saving?

## 2. Order: stations first, then shifts and assignment
- Request: create stations before shifts and assignments.
- Status: planned (`.plans/shift-model`). Guided by UX, not enforced: the flow is event, stations, shifts, open; the primary button after saving leads to the stations, then to the shifts (this also answers item 1).

## 3. Helper view: show that a station is already chosen
- Status: done. Overlapping shifts are grey and stay clickable: "Switch" moves the sign-up when exactly one own shift overlaps, with two or more the hint to sign out first.
- Idea: after a helper has signed up for a shift, the overlapping shifts are greyed out, with a way to change or withdraw.

## 4. Helper view: all shifts full
- Status: done. The helper view shows the fill status ("3/3") of every shift and says so when everything is full. There is no floater fallback any more (item 5).

## 5. Floater: maximum number per shift
- Status: obsolete (shift model): the floater is a normal station with a capacity per shift, so the maximum exists by design. Historical question was an unlimited built-in floater station.

## 6. Helpers who cannot do a whole shift (discussion)
Options to discuss:
- A. Not supported: managers cut shifts shorter (many short shifts). Zero code, matches the current model (no overlapping shifts per person).
- B. Partial sign-up: a helper gives a time window inside a shift. Breaks "capacity per shift" (capacity becomes a per-minute/per-quarter count) and the overlap rule; large change.
- C. Note only: free-text remark "can only come from 14:00" on the sign-up, managers handle it by hand. Small change, no capacity logic.
- Leaning (to confirm): A for the first event, C as cheap addition; B only if real demand shows up after the festival.

## 7. Team area: mail to helpers
- A form in "Team" where a manager writes a free-text mail to all helpers or only those not yet registered (not yet signed up for any shift).
- Constraints known: Uberspace SMTP limit 60 mails/hour (mail strategy still open, relay for 1 mail/s), mails must go through the job queue, no personal data in logs.
- Open: subject + text only, or a template; recipient preview/count before sending; unsubscribe/consent wording (GDPR); log of who sent what; reply-to address; one mail per recipient (no CC).
- Depends on the Team plan (`.plans/event-team/plan.md`).

## 8. Copy a shift or a day
- Dropped from the shift model plan for now (the old copy of a shift with its stations is gone). Wanted: copy one shift to other days, and copy a whole day.
- Open: what is copied (station, times, capacity), name collisions, target days.

## 9. Helper API and UI
- Own plan after the shift model: list shifts with fill status, sign up, change, withdraw (server-checked until the shift start), station description shown to helpers.
- Status: done (helper view: "My shifts / Today" and the shifts page, see `docs/CONCEPT.md`, UI and UX).

## 10. Reminder mails
- Own plan: mail 5 and 1 day before a shift, through the job queue (Uberspace limit 60 mails/hour).

## 11. Change log view for managers
- The assignment change log (`assignment_log`) is written, but there is no view yet. Wanted: managers of an event can read it (who changed which sign-up when, including removals with a removed member), filter by person, shift and station, paged, entries resolved to names.
- Open: who may see it (all managers is the proposal), what happens to it at archiving and in the deletion run (personal data), whether team changes (adding, promoting, removing members) get their own log.

## 12. Nickname suggestion in the name form
- A button next to the name field fills in a random nickname (adjective plus animal, word lists in the locale files, German and English) that the person can edit; the field itself stays empty by default so real or chosen names stay the norm. Names need not be unique.
- Left out of the helper view (`.plans/helper-view`) on purpose; a small addition once the name form exists.
