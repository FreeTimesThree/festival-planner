import type { HelperPlanDto, ShiftDto } from '~/composables/api-types';
import { fillStatus, shiftTimes, type FillLevel } from './day-overview';
import { groupShiftsByStation, shiftCardState, switchSource, type ShiftAction } from './helper-plan';

export interface SwitchSource {
  shiftId: string
  stationName: string
  /** Time range in the event zone. */
  time: string
}

export interface HelperCardView {
  shift: ShiftDto
  action: ShiftAction
  mine: boolean
  /** Shown dimmed: overlaps an own shift and is not an own shift itself. */
  dimmed: boolean
  time: string
  fill: { label: string, level: FillLevel, full: boolean }
  /** The own shift a `switch` would leave; null for every other action. */
  switchFrom: SwitchSource | null
  /** Names of the shift mates of an own shift; null stands for a mate without a name. Never ids or emails. */
  mates: (string | null)[]
}

export interface HelperStationView {
  id: string
  name: string
  location: string | null
  description: string | null
  cards: HelperCardView[]
}

/** The station sections of one day with everything a card shows (pure, so it can be tested without a DOM). */
export function helperDayView(plan: HelperPlanDto, dayDate: string, now: Date): HelperStationView[] {
  const zone = plan.event.timezone;
  const ctx = { mine: plan.mine, shifts: plan.shifts, now, eventStatus: plan.event.status };
  const stationName = (id: string) => plan.stations.find(s => s.id === id)?.name ?? '';
  return groupShiftsByStation(plan.shifts, plan.stations, dayDate, zone).map(({ station, shifts }) => ({
    id: station.id,
    name: station.name,
    location: station.location,
    description: station.description,
    cards: shifts.map((shift) => {
      const state = shiftCardState(shift, ctx);
      const source = state.action === 'switch' ? switchSource(state.overlapsOwn) : null;
      const fill = fillStatus(shift.count, shift.capacity);
      return {
        shift,
        action: state.action,
        mine: state.mine,
        dimmed: !state.mine && state.overlapsOwn.length > 0,
        time: shiftTimes(shift, zone),
        fill: { label: fill.label, level: fill.level, full: state.filled.full },
        switchFrom: source ? { shiftId: source.id, stationName: stationName(source.stationId), time: shiftTimes(source, zone) } : null,
        mates: state.mine ? plan.mates.filter(m => m.shiftId === shift.id).map(m => m.name) : [],
      };
    }),
  }));
}

/** Station and time range of an `overlap` conflict in the event zone. */
export function conflictLabel(conflict: { stationName: string, startsAt: string, endsAt: string }, zone: string): { station: string, time: string } {
  return { station: conflict.stationName, time: shiftTimes(conflict, zone) };
}
