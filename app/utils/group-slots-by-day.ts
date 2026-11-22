import { instantToLocal, PHASE, type Phase, type TimeRange } from '#shared/time'
import { dayAfter, dayBefore } from './calendar-days'

export interface SlotDay<T extends TimeRange> {
  /** YYYY-MM-DD in the event zone */
  date: string
  phase: Phase
  outsideEvent: boolean
  slots: T[]
}

/**
 * Days of the event (start day to end day in the zone) with their slots sorted by start, plus days
 * before/after the event only where slots exist. A slot is listed on the day it starts. An event
 * ending exactly at midnight does not include the following day.
 */
export function groupSlotsByDay<T extends TimeRange>(slots: readonly T[], event: TimeRange, zone: string): SlotDay<T>[] {
  const firstDay = instantToLocal(event.startsAt, zone).date
  const end = instantToLocal(event.endsAt, zone)
  const lastDay = end.date > firstDay && end.time === '00:00' ? dayBefore(end.date) : end.date

  const byDay = new Map<string, T[]>()
  for (const slot of slots) {
    const date = instantToLocal(slot.startsAt, zone).date
    const list = byDay.get(date)
    if (list) list.push(slot)
    else byDay.set(date, [slot])
  }

  const dates = new Set(byDay.keys())
  for (let d = firstDay; d <= lastDay; d = dayAfter(d)) dates.add(d)

  return [...dates].sort().map((date) => {
    const phase = date < firstDay ? PHASE.SETUP : date > lastDay ? PHASE.TEARDOWN : PHASE.EVENT
    const daySlots = (byDay.get(date) ?? []).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    return { date, phase, outsideEvent: phase !== PHASE.EVENT, slots: daySlots }
  })
}
