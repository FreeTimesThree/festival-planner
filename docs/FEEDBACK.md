# Feedback and ideas

Collected from discussions and tests. Each item has a status (open, planned, done); update it when work starts or finishes. Nothing is decided unless marked; each open item needs a short planning round before it is built.

| # | Item | Status |
|---|---|---|
| 1 | Event saved: Edit secondary, primary button to Days and shifts | open |
| 2 | Order: stations before shifts | open |
| 3 | Helper view: grey out other stations after a choice | open |
| 4 | Helper view: all full, offer floater | open |
| 5 | Floater: maximum per shift | open |
| 6 | Helpers who cannot do a whole shift | open (discussion) |
| 7 | Team area: mail to helpers | open |

Added in late Nov 2026.

## 1. Event saved: "Edit" secondary, primary button to "Days and shifts"
- After create/save the event page shows "Edit" as secondary button and next to it a primary button leading to "Days and shifts".
- Small UI change, no open question except: also shown on the event overview, or only right after saving?

## 2. Order: stations first, then shifts and assignment
- Request: create stations before shifts and assignments.
- Open: is this only about the guidance (navigation order, setup checklist, primary button target of item 1), or must the app enforce it (e.g. a shift needs at least the floater/one station)? Today stations get attached to shifts; check the current flow in the manager area before deciding.
- Interacts with item 1: the primary button might lead to "Stations" first.

## 3. Helper view: show that a station is already chosen
- When a helper has signed up for a station in a shift, the other stations of that shift are visually greyed out (one sign-up per person per slot, CONCEPT rule), with a way to change or withdraw.
- Open: grey out but still clickable (switch = move), or disabled with "withdraw first"?

## 4. Helper view: all stations full -> offer floater
- When every station of a shift is at capacity, the view says so and offers the floater fallback.
- Depends on item 5 (floater limit): if floaters are full too, say so.

## 5. Floater: maximum number per shift
- Changes a domain rule: today "Floater = built-in station, no capacity" (CLAUDE.md, docs/CONCEPT.md). New: a max number of floaters per shift.
- Open: default (unlimited until set?), set per shift or per event, what happens to existing sign-ups when the limit is lowered (same handling as capacity reduction of stations), CONCEPT/CLAUDE.md wording must change with it.

## 6. Helpers who cannot do a whole shift (discussion)
Options to discuss:
- A. Not supported: managers cut shifts shorter (many short shifts). Zero code, matches the current model (one sign-up per slot, no overlaps).
- B. Partial sign-up: a helper gives a time window inside a shift. Breaks "capacity per slot" (capacity becomes a per-minute/per-quarter count), overlap rule and the staffing matrix; large change.
- C. Note only: free-text remark "can only come from 14:00" on the sign-up, managers handle it by hand. Small change, no capacity logic.
- Leaning (to confirm): A for the first event, C as cheap addition; B only if real demand shows up after the festival.

## 7. Team area: mail to helpers
- A form in "Team" where a manager writes a free-text mail to all helpers or only those not yet registered (not yet signed up for any shift).
- Constraints known: Uberspace SMTP limit 60 mails/hour (mail strategy still open, relay for 1 mail/s), mails must go through the job queue, no personal data in logs.
- Open: subject + text only, or a template; recipient preview/count before sending; unsubscribe/consent wording (GDPR); log of who sent what; reply-to address; one mail per recipient (no CC).
- Depends on the Team plan (`.plans/event-team/plan.md`).
