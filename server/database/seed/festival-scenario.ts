// Reference festival scenario (plan "shift-model", Approach 8): 200 persons (1 owner, 3 managers, 196 helpers),
// four event days, 38 stations (4 setup, 30 event, 4 teardown), 502 shifts: every station has two shifts
// (setup, teardown) or four per event day (16), plus six extra event shifts overlapping their station's other
// shifts on day 1. Capacities are 2 to 4 (extra shifts 1 to 2). With `withAssignments` about 1000 sign-ups
// are added (some shifts empty, some partly filled, some full; no person overlaps, every capacity is kept).
// Plain Drizzle inserts and relative imports only: no Nuxt auto-imports or aliases, so Vitest and
// `tsx scripts/seed-dev.ts` can both load it. Deterministic: nothing here is random; the e-mail addresses
// carry a caller-chosen tag so the scenario can be built several times in one database (person.email is unique).
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { EVENT_STATUS } from '#shared/domain/event-status';
import { ASSIGNMENT_ACTION } from '#shared/domain/assignment-action';
import { addDays, zonedToInstant } from '#shared/time';
import { DEFAULT_ZONE } from '#shared/time/zones';
import type * as schema from '../schema';
import { assignment, assignmentLog, event, membership, person, shift, station } from '../schema';

type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface FestivalScenarioOptions {
  /** Part of every e-mail address (`helper-007.<tag>@example.test`); default `seed`. */
  emailTag?: string
  /** First event day as local calendar date; default 10 July 2026. */
  firstEventDay?: { year: number, month: number, day: number }
  name?: string
  /** Also sign helpers up for shifts (with log rows); default false. */
  withAssignments?: boolean
}

export const FESTIVAL = {
  persons: 200,
  managers: 3,
  eventDays: 4,
  setupStations: 4,
  teardownStations: 4,
  eventStations: 30,
} as const;

type Phase = 'setup' | 'event' | 'teardown';

/** Day 1 extra shifts: 10:00 to 14:00 overlaps the 8-12 and 12-16 shifts of the same station. */
const EXTRA_SHIFT_EVERY = 5;
const SETUP_TEARDOWN_HOURS: ReadonlyArray<readonly [number, number]> = [[10, 14], [14, 18]];
const EVENT_HOURS: ReadonlyArray<readonly [number, number]> = [[8, 12], [12, 16], [16, 20], [20, 24]];

export async function buildFestivalScenario(db: Db, options: FestivalScenarioOptions = {}) {
  const zone = DEFAULT_ZONE;
  const tag = options.emailTag ?? 'seed';
  const day = options.firstEventDay ?? { year: 2026, month: 7, day: 10 };
  const at = (dayOffset: number, hour: number) =>
    // hour 24 means midnight at the end of the day; zonedToInstant needs a valid wall clock, so roll over via addDays
    addDays(zonedToInstant({ ...day, hour: hour % 24, minute: 0 }, zone), dayOffset + (hour === 24 ? 1 : 0), zone);

  // Persons: index 0 owner, 1..3 managers, the rest plain helpers.
  const personRows = await db.insert(person).values(
    Array.from({ length: FESTIVAL.persons }, (_, i) => ({
      email: `helper-${String(i).padStart(3, '0')}.${tag}@example.test`,
      name: i === 0 ? 'Owner' : `Helper ${i}`,
    })),
  ).returning();
  // returning() keeps insert order, but sort by email to be explicit and stable.
  const persons = personRows.sort((a, b) => a.email.localeCompare(b.email));
  const owner = persons[0]!;

  const [eventRow] = await db.insert(event).values({
    ownerId: owner.id,
    name: options.name ?? 'Reference festival',
    startsAt: at(0, 8),
    endsAt: at(FESTIVAL.eventDays - 1, 24),
    timezone: zone,
    status: EVENT_STATUS.ONGOING,
  }).returning();
  const eventId = eventRow!.id;

  await db.insert(membership).values(persons.map((p, i) => ({
    eventId,
    personId: p.id,
    isOwner: i === 0,
    isManager: i >= 1 && i <= FESTIVAL.managers,
  })));

  // Stations: 4 setup, 4 teardown, 30 event; capacity of their shifts = 2 + index % 3 (2, 3 or 4).
  const stationSpecs: Array<{ phase: Phase, name: string, capacity: number }> = [];
  const addStations = (phase: Phase, count: number, label: string) => {
    for (let i = 0; i < count; i++) {
      stationSpecs.push({ phase, name: `${label} ${i + 1}`, capacity: 2 + (stationSpecs.length % 3) });
    }
  };
  addStations('setup', FESTIVAL.setupStations, 'Setup station');
  addStations('teardown', FESTIVAL.teardownStations, 'Teardown station');
  addStations('event', FESTIVAL.eventStations, 'Station');
  const stationRows = await db.insert(station).values(stationSpecs.map(s => ({ eventId, name: s.name }))).returning();
  const stations = stationSpecs.map(spec => ({ ...stationRows.find(r => r.name === spec.name)!, phase: spec.phase, capacity: spec.capacity }));

  // Shifts: setup the day before, event days, teardown the day after.
  const shiftSpecs: Array<{ stationId: string, phase: Phase, startsAt: Date, endsAt: Date, capacity: number }> = [];
  let eventStationIndex = 0;
  for (const st of stations) {
    const base = { stationId: st.id, phase: st.phase, capacity: st.capacity };
    if (st.phase === 'setup' || st.phase === 'teardown') {
      const dayOffset = st.phase === 'setup' ? -1 : FESTIVAL.eventDays;
      for (const [from, to] of SETUP_TEARDOWN_HOURS) {
        shiftSpecs.push({ ...base, startsAt: at(dayOffset, from), endsAt: at(dayOffset, to) });
      }
      continue;
    }
    for (let d = 0; d < FESTIVAL.eventDays; d++) {
      for (const [from, to] of EVENT_HOURS) {
        shiftSpecs.push({ ...base, startsAt: at(d, from), endsAt: at(d, to) });
      }
    }
    if (eventStationIndex % EXTRA_SHIFT_EVERY === 0) {
      shiftSpecs.push({ ...base, startsAt: at(0, 10), endsAt: at(0, 14), capacity: 1 + (eventStationIndex % 2) });
    }
    eventStationIndex++;
  }
  const shiftRows = await db.insert(shift).values(shiftSpecs.map(({ phase: _phase, ...row }) => ({ eventId, ...row }))).returning();
  // returning() keeps insert order
  const shifts = shiftSpecs.map((spec, i) => ({ ...spec, id: shiftRows[i]!.id }));

  const assignments = options.withAssignments ? await seedAssignments(db, eventId, persons, shifts) : 0;

  return {
    eventId,
    ownerId: owner.id,
    managerIds: persons.slice(1, 1 + FESTIVAL.managers).map(p => p.id),
    persons,
    stations,
    shifts,
    assignments,
  };
}

interface SeedShift { id: string, stationId: string, startsAt: Date, endsAt: Date, capacity: number }

/**
 * Signs persons up shift by shift in start order. Fill level cycles through empty, one, full, one short of
 * full and half; a person is taken only when free (their last shift ended before this one starts).
 */
async function seedAssignments(db: Db, eventId: string, persons: Array<{ id: string }>, shifts: SeedShift[]) {
  const fillOf = (capacity: number, i: number) => [0, 1, capacity, Math.max(capacity - 1, 0), Math.ceil(capacity / 2)][i % 5]!;
  const busyUntil = new Map<string, number>();
  const rows: Array<{ eventId: string, shiftId: string, personId: string, stationId: string }> = [];
  let cursor = 0;
  const ordered = [...shifts].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  ordered.forEach((sh, i) => {
    let wanted = fillOf(sh.capacity, i);
    for (let tried = 0; tried < persons.length && wanted > 0; tried++) {
      const candidate = persons[(cursor + tried) % persons.length]!;
      if ((busyUntil.get(candidate.id) ?? 0) > sh.startsAt.getTime()) {
        continue;
      }
      busyUntil.set(candidate.id, sh.endsAt.getTime());
      rows.push({ eventId, shiftId: sh.id, personId: candidate.id, stationId: sh.stationId });
      wanted--;
      cursor = (cursor + tried + 1) % persons.length;
      tried = -1; // restart the scan behind the chosen person
    }
  });
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await db.insert(assignment).values(chunk.map(({ stationId: _s, ...r }) => r));
    await db.insert(assignmentLog).values(chunk.map(r => ({
      eventId,
      shiftId: r.shiftId,
      personId: r.personId,
      stationId: r.stationId,
      action: ASSIGNMENT_ACTION.SIGNED_UP,
      authorId: r.personId,
    })));
  }
  return rows.length;
}

export type FestivalScenario = Awaited<ReturnType<typeof buildFestivalScenario>>;
