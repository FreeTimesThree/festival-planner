# Festival Planner – User guide

For people who use the app: organisers and helpers. The technical background is in [CONCEPT.md](CONCEPT.md).

## The idea in one minute

Helpers sign up for a **shift** at a **station**. Two separate things make up a plan:

| | What it answers | Examples |
| --- | --- | --- |
| **Day → Shift** | *When?* A pure time slot, nothing else. | "Saturday 9:00–13:30", "Sunday afternoon" |
| **Station** | *Where / what task?* A place or job, independent of time. | "Bar", "Bicycle parking", "Cash desk" |

![Shifts and stations](images/concept_shifts_stations.svg)

A station is not tied to one time and a shift is not tied to one task. You combine them: for every shift you say **which stations are staffed and how many helpers each one needs**.

| Station | Sat morning | Sat afternoon | Sun morning |
| --- | --- | --- | --- |
| Bar | 4 | 6 | 2 |
| Bicycle parking | 2 | 2 | – |
| Cash desk | – | 3 | 3 |

An empty cell means the station is not staffed in that shift and nobody can sign up there. A helper chooses one shift and then exactly **one** station in it, or the **floater**.

**Floater** (German: Springer) is a built-in station in every shift. It needs no number: helpers who fit nowhere else, or who want to help where needed, sign up as floaters, and managers send them where a station runs short.

Rules that help to remember:
- One sign-up per person and shift; two overlapping shifts are not possible.
- A helper can change or cancel until the shift starts. Managers can change anything at any time.
- Shifts are created per day. The days **before** the event are setup days (Aufbau), the days **after** are teardown days (Abbau).

## Roles

A person can have different roles in different events. Everyone signs in with their email address and a code that is mailed to them (no password).

![Roles](images/roles_overview.svg)

| Role | Scope | What they can do |
| --- | --- | --- |
| **Platform admin** | whole installation | Decides who may create events (the owner allowlist). Sees no event data. |
| **Owner** (creator) | one event | Creates the event. Does everything a manager does, and alone: open the event for helpers, archive it, delete it, use the helper pool. |
| **Manager** | one event | Edits event data, days and shifts, stations and numbers. Adds managers and helpers by email. Signs helpers up or removes them at any time. Sends messages, sees who is missing, ends sessions, releases a locked login. |
| **Helper** | one event | Signs up for shifts and stations, changes or cancels until the shift starts, reads messages and writes to the managers or to their own station. |

Every manager is also a helper and can sign up like anyone else. The owner is always a manager.

How someone gets a role:
1. The platform admin puts an email address on the **allowlist**. That person can create events and becomes the owner of them.
2. The owner or a manager adds managers and helpers to the event by email address. Only known addresses receive a login code.

## An event over time

![Event over time](images/event_timeline.svg)

1. **Planning (status "concept")**: the owner creates the event with name, dates and languages. Managers add the days, create shifts, create stations and enter the numbers. Helpers can already be added but cannot sign up yet.
2. **Open for helpers (status "ongoing")**: the owner opens the event. Helpers sign up, change and cancel until a shift starts. Managers watch the staffing and fill gaps with floaters. The owner can take the event back to planning only while nobody has signed up.
3. **During the event**: managers can still change anything, also in running and past shifts. Helpers can no longer change a shift that has started.
4. **Archived**: the owner archives the event. It becomes read-only, and after a fixed period all personal data is deleted automatically. Only anonymous statistics remain.

**Phases** are labels, not steps you switch: a shift that starts before the event start is *setup* (Aufbau), one that ends after the event end is *teardown* (Abbau), all others are *event*. Changing the event dates only changes these labels.

The event starts at 00:00 of its first day and ends at 24:00 of its last day, unless the organiser enters times. All times are shown in the event's time zone (Europe/Berlin), 24-hour clock.

## Where to find what (manager area)

| Menu | Use it to |
| --- | --- |
| Overview | Change name, dates and languages; open the event for helpers. |
| Days and shifts | See all days side by side, add or copy shifts. |
| Stations | Create, rename and delete stations of the event. |

A sensible order for a new event: create the event, create the **stations**, add the days and **shifts**, set the number of helpers per station and shift, then open the event for helpers.
