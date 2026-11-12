// Reference festival scenario (plan "data-model-and-rules", Approach 8): 200 helpers, four event days,
// 20 slots, 38 stations plus the floater, 496 station_slot rows. Plain Drizzle inserts and relative imports
// only: no Nuxt auto-imports or aliases, so Vitest and `tsx scripts/seed-dev.ts` can both load it.
// Deterministic: nothing here is random; the e-mail addresses carry a caller-chosen tag so the scenario
// can be built several times in one database (person.email is unique).
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { EVENT_STATUS } from '../../../shared/domain/event-status'
import { STATION_KIND } from '../../../shared/domain/station-kind'
import { addDays, zonedToInstant } from '../../../shared/time'
import { DEFAULT_ZONE } from '../../../shared/time/zones'
import type * as schema from '../schema'
import { event, membership, person, slot, station, stationSlot } from '../schema'

type Db = PgDatabase<PgQueryResultHKT, typeof schema>

export interface FestivalScenarioOptions {
  /** Part of every e-mail address (`helper-007.<tag>@example.test`); default `seed`. */
  emailTag?: string
  /** First event day as local calendar date; default 10 July 2026. */
  firstEventDay?: { year: number, month: number, day: number }
  name?: string
}

export const FESTIVAL = {
  persons: 200,
  managers: 3,
  eventDays: 4,
  setupStations: 4,
  teardownStations: 4,
  eventStations: 30,
} as const

type SlotKind = 'setup' | 'event' | 'teardown'

const SETUP_TEARDOWN_HOURS: ReadonlyArray<readonly [number, number]> = [[10, 14], [14, 18]]
const EVENT_HOURS: ReadonlyArray<readonly [number, number]> = [[8, 12], [12, 16], [16, 20], [20, 24]]

export async function buildFestivalScenario(db: Db, options: FestivalScenarioOptions = {}) {
  const zone = DEFAULT_ZONE
  const tag = options.emailTag ?? 'seed'
  const day = options.firstEventDay ?? { year: 2026, month: 7, day: 10 }
  const at = (dayOffset: number, hour: number) =>
    // hour 24 means midnight at the end of the day; zonedToInstant needs a valid wall clock, so roll over via addDays
    addDays(zonedToInstant({ ...day, hour: hour % 24, minute: 0 }, zone), dayOffset + (hour === 24 ? 1 : 0), zone)

  // Persons: index 0 owner, 1..3 managers, the rest plain helpers.
  const personRows = await db.insert(person).values(
    Array.from({ length: FESTIVAL.persons }, (_, i) => ({
      email: `helper-${String(i).padStart(3, '0')}.${tag}@example.test`,
      name: i === 0 ? 'Owner' : `Helper ${i}`,
    })),
  ).returning()
  // returning() keeps insert order, but sort by email to be explicit and stable.
  const persons = personRows.sort((a, b) => a.email.localeCompare(b.email))
  const owner = persons[0]!

  const [eventRow] = await db.insert(event).values({
    ownerId: owner.id,
    name: options.name ?? 'Reference festival',
    startsAt: at(0, 8),
    endsAt: at(FESTIVAL.eventDays - 1, 24),
    timezone: zone,
    status: EVENT_STATUS.ONGOING,
  }).returning()
  const eventId = eventRow!.id

  await db.insert(membership).values(persons.map((p, i) => ({
    eventId,
    personId: p.id,
    isOwner: i === 0,
    isManager: i >= 1 && i <= FESTIVAL.managers,
  })))

  const [floaterRow] = await db.insert(station).values({
    eventId,
    name: '',
    kind: STATION_KIND.FLOATER,
  }).returning()

  // Slots: day before (setup), event days, day after (teardown).
  const slotSpecs: Array<{ kind: SlotKind, name: string, startsAt: Date, endsAt: Date }> = []
  SETUP_TEARDOWN_HOURS.forEach(([from, to], i) => {
    slotSpecs.push({ kind: 'setup', name: `Setup ${i + 1}`, startsAt: at(-1, from), endsAt: at(-1, to) })
  })
  for (let d = 0; d < FESTIVAL.eventDays; d++) {
    EVENT_HOURS.forEach(([from, to], i) => {
      slotSpecs.push({ kind: 'event', name: `Day ${d + 1} slot ${i + 1}`, startsAt: at(d, from), endsAt: at(d, to) })
    })
  }
  SETUP_TEARDOWN_HOURS.forEach(([from, to], i) => {
    slotSpecs.push({ kind: 'teardown', name: `Teardown ${i + 1}`, startsAt: at(FESTIVAL.eventDays, from), endsAt: at(FESTIVAL.eventDays, to) })
  })
  const slotRows = await db.insert(slot).values(slotSpecs.map(({ name, startsAt, endsAt }) => ({ eventId, name, startsAt, endsAt }))).returning()
  const slots = slotSpecs.map((spec, i) => ({ ...spec, ...slotRows.find(r => r.name === spec.name)!, kind: spec.kind, index: i }))

  // Stations: 4 setup, 4 teardown, 30 event. `required` = 2 + index % 3 (2, 3 or 4).
  const stationSpecs: Array<{ kind: SlotKind, name: string, required: number }> = []
  for (let i = 0; i < FESTIVAL.setupStations; i++) stationSpecs.push({ kind: 'setup', name: `Setup station ${i + 1}`, required: 2 + (stationSpecs.length % 3) })
  for (let i = 0; i < FESTIVAL.teardownStations; i++) stationSpecs.push({ kind: 'teardown', name: `Teardown station ${i + 1}`, required: 2 + (stationSpecs.length % 3) })
  for (let i = 0; i < FESTIVAL.eventStations; i++) stationSpecs.push({ kind: 'event', name: `Station ${i + 1}`, required: 2 + (stationSpecs.length % 3) })
  const stationRows = await db.insert(station).values(stationSpecs.map(s => ({ eventId, name: s.name, kind: STATION_KIND.NORMAL }))).returning()
  // `phase` says in which kind of slots the station is offered (the row's own `kind` is normal/floater)
  const stations = stationSpecs.map(spec => ({ ...stationRows.find(r => r.name === spec.name)!, phase: spec.kind, required: spec.required }))

  const stationSlotValues = stations.flatMap(st =>
    slots.filter(sl => sl.kind === st.phase).map(sl => ({ eventId, stationId: st.id, slotId: sl.id, required: st.required })),
  )
  const stationSlots = await db.insert(stationSlot).values(stationSlotValues).returning()

  return {
    eventId,
    ownerId: owner.id,
    managerIds: persons.slice(1, 1 + FESTIVAL.managers).map(p => p.id),
    floaterStationId: floaterRow!.id,
    persons,
    slots,
    stations,
    stationSlots,
  }
}

export type FestivalScenario = Awaited<ReturnType<typeof buildFestivalScenario>>
