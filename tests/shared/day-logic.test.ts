import { describe, expect, it } from 'vitest'
import { instantToLocal, localToInstant } from '#shared/time'
import { dayAfter, dayBefore } from '~/utils/calendar-days'
import { dayNavigation } from '~/utils/day-navigation'
import { errorMessageKey, GENERIC_ERROR_KEY } from '~/utils/error-message-key'
import { groupSlotsByDay } from '~/utils/group-slots-by-day'
import { copySlotName, defaultSlotName } from '~/utils/slot-names'

const B = 'Europe/Berlin'
const NY = 'America/New_York'
const iso = (d: Date) => d.toISOString()
const slot = (startsAt: string, endsAt: string, id = startsAt) => ({ id, startsAt: new Date(startsAt), endsAt: new Date(endsAt) })

describe('localToInstant / instantToLocal', () => {
  it('interprets the values in the given zone', () => {
    expect(iso(localToInstant('2026-07-12', '09:00', B))).toBe('2026-07-12T07:00:00.000Z')
    expect(iso(localToInstant('2026-01-12', '09:00', B))).toBe('2026-01-12T08:00:00.000Z')
    expect(iso(localToInstant('2026-07-12', '09:00', NY))).toBe('2026-07-12T13:00:00.000Z')
  })
  it('24:00 is 00:00 of the next day, also over month and year ends', () => {
    expect(iso(localToInstant('2026-07-12', '24:00', B))).toBe(iso(localToInstant('2026-07-13', '00:00', B)))
    expect(iso(localToInstant('2026-07-31', '24:00', B))).toBe('2026-07-31T22:00:00.000Z')
    expect(iso(localToInstant('2026-12-31', '24:00', B))).toBe('2026-12-31T23:00:00.000Z')
  })
  it('March change day: gap resolves to the next valid time, 24:00 on the day before is correct', () => {
    expect(iso(localToInstant('2026-03-29', '02:30', B))).toBe('2026-03-29T01:30:00.000Z')
    expect(iso(localToInstant('2026-03-28', '24:00', B))).toBe('2026-03-28T23:00:00.000Z')
    // The change day is 23 hours long.
    expect(localToInstant('2026-03-30', '00:00', B).getTime() - localToInstant('2026-03-29', '00:00', B).getTime()).toBe(23 * 3600_000)
  })
  it('October change day: ambiguous time resolves to the first occurrence', () => {
    expect(iso(localToInstant('2026-10-25', '02:30', B))).toBe('2026-10-25T00:30:00.000Z')
    expect(localToInstant('2026-10-26', '00:00', B).getTime() - localToInstant('2026-10-25', '00:00', B).getTime()).toBe(25 * 3600_000)
  })
  it('works for a zone other than Berlin', () => {
    expect(iso(localToInstant('2026-03-08', '02:30', NY))).toBe('2026-03-08T07:30:00.000Z')
    expect(instantToLocal(new Date('2026-07-12T03:30:00Z'), NY)).toEqual({ date: '2026-07-11', time: '23:30' })
  })
  it('instantToLocal round trips', () => {
    const i = localToInstant('2026-07-12', '13:30', B)
    expect(instantToLocal(i, B)).toEqual({ date: '2026-07-12', time: '13:30' })
  })
  it('rejects malformed input', () => {
    expect(() => localToInstant('2026-07-12', '24:30', B)).toThrow()
    expect(() => localToInstant('12.07.2026', '09:00', B)).toThrow()
  })
})

describe('groupSlotsByDay', () => {
  const event = (from: string, to: string) => ({ startsAt: localToInstant(from, '00:00', B), endsAt: localToInstant(to, '24:00', B) })

  it('empty event still lists its days', () => {
    const days = groupSlotsByDay([], event('2026-07-10', '2026-07-12'), B)
    expect(days.map(d => d.date)).toEqual(['2026-07-10', '2026-07-11', '2026-07-12'])
    expect(days.every(d => d.phase === 'event' && !d.outsideEvent && d.slots.length === 0)).toBe(true)
  })
  it('one-day event', () => {
    const s = slot('2026-07-10T07:00:00Z', '2026-07-10T11:00:00Z')
    const days = groupSlotsByDay([s], event('2026-07-10', '2026-07-10'), B)
    expect(days).toHaveLength(1)
    expect(days[0]!.slots).toEqual([s])
  })
  it('uses the event zone for the day of a slot and sorts by start', () => {
    // 22:30 UTC on the 10th is 00:30 on the 11th in Berlin.
    const late = slot('2026-07-10T22:30:00Z', '2026-07-11T02:00:00Z', 'late')
    const early = slot('2026-07-11T05:00:00Z', '2026-07-11T06:00:00Z', 'early')
    const days = groupSlotsByDay([early, late], event('2026-07-10', '2026-07-11'), B)
    expect(days[0]!.slots).toEqual([])
    expect(days[1]!.slots.map(s => s.id)).toEqual(['late', 'early'])
  })
  it('a shift crossing midnight is listed on the day it starts', () => {
    const s = slot('2026-07-10T20:00:00Z', '2026-07-11T02:00:00Z') // 22:00 to 04:00 Berlin
    const days = groupSlotsByDay([s], event('2026-07-10', '2026-07-11'), B)
    expect(days[0]!.slots).toEqual([s])
    expect(days[1]!.slots).toEqual([])
  })
  it('adds setup and teardown days only where slots exist', () => {
    const setup = slot('2026-07-08T07:00:00Z', '2026-07-08T09:00:00Z')
    const teardown = slot('2026-07-13T07:00:00Z', '2026-07-13T09:00:00Z')
    const days = groupSlotsByDay([teardown, setup], event('2026-07-10', '2026-07-11'), B)
    expect(days.map(d => [d.date, d.phase, d.outsideEvent])).toEqual([
      ['2026-07-08', 'setup', true],
      ['2026-07-10', 'event', false],
      ['2026-07-11', 'event', false],
      ['2026-07-13', 'teardown', true],
    ])
  })
  it('an event ending at 24:00 does not show the following day', () => {
    const days = groupSlotsByDay([], event('2026-07-10', '2026-07-11'), B)
    expect(days.map(d => d.date)).toEqual(['2026-07-10', '2026-07-11'])
  })
  it('event over the March DST change has no missing or doubled day', () => {
    const days = groupSlotsByDay([], event('2026-03-28', '2026-03-30'), B)
    expect(days.map(d => d.date)).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
  })
  it('event over the October DST change', () => {
    const s = slot('2026-10-25T22:30:00Z', '2026-10-25T23:30:00Z') // 23:30 Berlin on the 25th
    const days = groupSlotsByDay([s], event('2026-10-24', '2026-10-26'), B)
    expect(days.map(d => d.date)).toEqual(['2026-10-24', '2026-10-25', '2026-10-26'])
    expect(days[1]!.slots).toEqual([s])
  })
  it('dayBefore / dayAfter cross month and year ends', () => {
    expect(dayBefore('2026-03-01')).toBe('2026-02-28')
    expect(dayAfter('2026-12-31')).toBe('2027-01-01')
    expect(dayAfter('2028-02-28')).toBe('2028-02-29')
  })
})

describe('slot names', () => {
  it('default name per locale, 24 h, no leading zero on the hour', () => {
    expect(defaultSlotName('2026-07-12', '09:00', '13:30', 'de')).toBe('12.07.2026 9.00-13.30')
    expect(defaultSlotName('2026-07-12', '09:00', '13:30', 'en')).toBe('12/07/2026 9.00-13.30')
    expect(defaultSlotName('2026-07-12', '00:00', '24:00', 'de')).toBe('12.07.2026 0.00-24.00')
    expect(defaultSlotName('2026-07-12', '15:05', '18:00', 'en')).toBe('12/07/2026 15.05-18.00')
  })
  const base = { targetDate: '2026-07-13', startTime: '09:00', endTime: '13:30' }
  it('copy of a slot with its default name gets the default name of the new day', () => {
    const sourceDefaultName = defaultSlotName('2026-07-12', '09:00', '13:30', 'de')
    expect(copySlotName({ ...base, sourceName: sourceDefaultName, sourceDefaultName, locale: 'de' })).toBe('13.07.2026 9.00-13.30')
    const en = defaultSlotName('2026-07-12', '09:00', '13:30', 'en')
    expect(copySlotName({ ...base, sourceName: en, sourceDefaultName: en, locale: 'en' })).toBe('13/07/2026 9.00-13.30')
  })
  it('a renamed source keeps its name, including unusual characters', () => {
    const sourceDefaultName = defaultSlotName('2026-07-12', '09:00', '13:30', 'de')
    expect(copySlotName({ ...base, sourceName: 'Früh <b>Schicht</b> 🚲', sourceDefaultName, locale: 'de' })).toBe('Früh <b>Schicht</b> 🚲')
  })
})

describe('dayNavigation', () => {
  it('first, middle, last and only day', () => {
    const days = ['a', 'b', 'c']
    expect(dayNavigation(days, 0)).toEqual({ previous: null, next: 1 })
    expect(dayNavigation(days, 1)).toEqual({ previous: 0, next: 2 })
    expect(dayNavigation(days, 2)).toEqual({ previous: 1, next: null })
    expect(dayNavigation(['a'], 0)).toEqual({ previous: null, next: null })
  })
})

describe('errorMessageKey', () => {
  it('maps known codes and falls back to the generic key', () => {
    expect(errorMessageKey('slot_has_assignments')).toBe('errors.slot_has_assignments')
    expect(errorMessageKey('something_new')).toBe(GENERIC_ERROR_KEY)
    expect(errorMessageKey(undefined)).toBe(GENERIC_ERROR_KEY)
    expect(errorMessageKey('')).toBe(GENERIC_ERROR_KEY)
  })
})
