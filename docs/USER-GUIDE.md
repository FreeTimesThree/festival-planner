# Festival Planner – User guide

For people who use the app: organisers and helpers. The technical background is in [CONCEPT.md](CONCEPT.md).

## The idea in one minute

Helpers sign up for a **shift** at a **station**. Two things make up a plan:

| | What it answers | Examples |
| --- | --- | --- |
| **Station** | *Where / what task?* A place or job with a short description that helpers see. | "Bar", "Bicycle parking", "Cash desk (bring a float)" |
| **Shift** | *When and how many?* A station, a start, an end and the number of helpers it takes. | "Bar, Saturday 9:00-13:30, 4 helpers" |

![Stations and shifts](images/concept_shifts_stations.svg)

A station exists once for the whole event; you add as many shifts to it as you need. Shifts of one station may overlap (for example an early and a longer group). A shift can end after midnight; it is shown on the day it starts.

Every shift shows its **fill status**, for example **2/3**: two of three places are taken. The number of helpers is a hard maximum: a full shift takes nobody more, not even from managers.

A station for helpers who fit nowhere else (German: Springer) is simply a station with a name and a number like any other; managers create it when they want it.

Rules that help to remember:
- A helper signs up for a shift; two overlapping shifts are not possible (a shift that ends at 11:00 and one that starts at 11:00 are fine).
- A helper can change or cancel until the shift starts. Managers can change anything at any time.
- Shifts are created per day. The days **before** the event are setup days (Aufbau), the days **after** are teardown days (Abbau).
- A shift or station that already has sign-ups cannot be deleted.

## Roles

A person can have different roles in different events. Everyone signs in with their email address and a code that is mailed to them (no password).

![Roles](images/roles_overview.svg)

| Role | Scope | What they can do |
| --- | --- | --- |
| **Platform admin** | whole installation | Decides who may create events (the owner allowlist). Sees no event data. |
| **Owner** (creator) | one event | Creates the event. Does everything a manager does, and alone: open the event for helpers, archive it, delete it, use the helper pool. |
| **Manager** | one event | Edits event data, stations and shifts. Adds managers and helpers by email. Signs helpers up or removes them at any time. Sends messages, sees who is missing, ends sessions, releases a locked login. |
| **Helper** | one event | Signs up for shifts, changes or cancels until the shift starts, reads messages and writes to the managers or to their own station. |

Every manager is also a helper and can sign up like anyone else. The owner is always a manager.

How someone gets a role:
1. The platform admin puts an email address on the **allowlist**. That person can create events and becomes the owner of them.
2. The owner or a manager adds managers and helpers to the event by email address. Only known addresses receive a login code.

## Invitations by mail

When you add people to an event that is open for helpers ("ongoing"), each new person gets one invitation mail with the event, the dates, their role and a link to sign in. While the event is still in planning, nothing is sent; the invitations go out when you open the event. Nobody is invited twice: removing and re-adding someone does not send again. On the **Team** page each row shows the invitation status (waiting, sent or failed), and **Send again** sends it once more (at most once a minute per person).

## An event over time

![Event over time](images/event_timeline.svg)

1. **Planning (status "concept")**: the owner creates the event with name, dates and languages. Managers create the stations and then add shifts to the days. Helpers can already be added but cannot sign up yet.
2. **Open for helpers (status "ongoing")**: the owner opens the event. Helpers sign up, change and cancel until a shift starts. Managers watch the fill status and fill gaps. The owner can take the event back to planning only while nobody has signed up.
3. **During the event**: managers can still change anything, also in running and past shifts. Helpers can no longer change a shift that has started.
4. **Archived**: the owner archives the event. It becomes read-only, and after a fixed period all personal data is deleted automatically. Only anonymous statistics remain.

**Phases** are labels, not steps you switch: a shift that starts before the event start is *setup* (Aufbau), one that ends after the event end is *teardown* (Abbau), all others are *event*. Changing the event dates only changes these labels.

The event starts at 00:00 of its first day and ends at 24:00 of its last day, unless the organiser enters times. All times are shown in the event's time zone (Europe/Berlin), 24-hour clock.

## Helpers: your shifts

Sign in and open the event. There are two pages:

- **My shifts / Today** shows your next shift, highlighted, with station, place, description and the people on the same shift. A shift that is running now is marked "Running now". Your other shifts follow by day; past ones are at the bottom.
- **Shifts** shows all shifts of the event. Pick a day at the top; each station is a section, and its shifts are cards with time and fill status.

What you can do:
- **Sign up**: press "Sign up" on a shift with free places. A full shift takes nobody more.
- **Sign out**: press "Sign out" on one of your shifts. It takes effect at once, without a question. You can do this until the shift starts.
- **Switch**: a shift that overlaps one of your own shifts is grey. "Switch" moves your sign-up to it, if exactly one of your shifts overlaps. If two or more overlap, sign out of those first.
- Two of your shifts cannot overlap. A shift that ends at 11:00 and one that starts at 11:00 are fine.

What the signs mean:
- **Fill status** as text: "2/3" means two of three places are taken; "Full" means no place is left.
- **Grey** means the shift overlaps one of your shifts. The text always tells you the same, colour is never the only signal.
- A shift that has started has no action any more.

**Your name**: before your first sign-up you enter a name. An alias is fine. The other people on your shift see this name, not your email address. People without a name show as "Helper without name". You can change the name any time under "My name" in the profile menu.

The numbers refresh when you open the page, after each change and when you come back to the app.

If the event is not open for helpers yet, the page only says so. After the event is archived, you can still see your shifts, but not change them.

## Where to find what (manager area)

| Menu | Use it to |
| --- | --- |
| Overview | Change name, dates and languages; open the event for helpers. |
| Stations | Create, edit and delete stations (name, place, description). |
| Days and shifts | Pick a day in the timeline on top (or step with previous/next), see the stations as columns with the fill status of each shift; add, edit and delete shifts. |

The planning flow: create the event, create the **stations**, add **shifts** to the days (station, times, number of helpers), then open the event for helpers.
