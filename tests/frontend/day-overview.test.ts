import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import DayColumns from '~/components/DayColumns.vue'
import type { SlotDto } from '~/composables/api-types'
import { buildDays, defaultDayIndex, indexFromScroll, phaseLabelKey, shiftTimes } from '~/utils/day-overview'

const ZONE = 'Europe/Berlin'
const event = { id: 'e1', timezone: ZONE, startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' } // 10.-12.07.
const slot = (id: string, start: string, end: string, phase?: SlotDto['phase']): SlotDto => ({ id, name: id, startsAt: start, endsAt: end, phase })

const slots = [
  slot('a', '2026-07-10T07:00:00.000Z', '2026-07-10T11:00:00.000Z', 'event'),
  slot('setup', '2026-07-09T08:00:00.000Z', '2026-07-09T10:00:00.000Z', 'setup'),
]

vi.stubGlobal('useI18n', () => ({ locale: ref('de') }))
const messages: Record<string, string> = { 'days.addShift': '+ Schicht', 'days.addSetup': '+ Aufbau', 'days.addTeardown': '+ Abbau', 'days.phase.setup': 'Aufbau', 'days.phase.teardown': 'Abbau' }
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }

function render(selectedIndex: number, data = slots) {
  return mount(DayColumns, {
    props: { event, days: buildDays(event, data), selectedIndex },
    global: { mocks: { $t: (k: string) => messages[k] ?? k }, stubs: { NuxtLink } },
  })
}

describe('day overview helpers', () => {
  const days = buildDays(event, slots)
  it('selects today if it is a day, else the first day', () => {
    expect(days.map(d => d.date)).toEqual(['2026-07-09', '2026-07-10', '2026-07-11', '2026-07-12'])
    expect(defaultDayIndex(days, new Date('2026-07-11T10:00:00Z'), ZONE)).toBe(2)
    expect(defaultDayIndex(days, new Date('2026-07-10T22:30:00Z'), ZONE)).toBe(2) // already the 11th in Berlin
    expect(defaultDayIndex(days, new Date('2026-08-01T10:00:00Z'), ZONE)).toBe(0)
  })
  it('labels only setup and teardown', () => {
    expect(phaseLabelKey('setup')).toBe('setup')
    expect(phaseLabelKey('teardown')).toBe('teardown')
    expect(phaseLabelKey('event')).toBeNull()
    expect(phaseLabelKey(undefined)).toBeNull()
  })
  it('shows 24 h times in the event zone, midnight end as 24:00', () => {
    expect(shiftTimes(slots[0]!, ZONE)).toBe('09:00–13:00')
    expect(shiftTimes(slot('x', '2026-07-10T22:00:00.000Z', '2026-07-11T22:00:00.000Z'), ZONE)).toBe('00:00–24:00')
  })
  it('maps a scroll position to a day index within bounds', () => {
    expect(indexFromScroll(0, 400, 4)).toBe(0)
    expect(indexFromScroll(790, 400, 4)).toBe(2)
    expect(indexFromScroll(9999, 400, 4)).toBe(3)
    expect(indexFromScroll(10, 0, 4)).toBe(0)
  })
})

describe('DayColumns', () => {
  it('renders one column per day with "+ Schicht" and the two edge buttons', () => {
    const w = render(1)
    expect(w.findAll('[data-test="day"]')).toHaveLength(4)
    expect(w.findAll('[data-test="add-shift"]')).toHaveLength(4)
    expect(w.get('[data-test="add-setup"]').text()).toBe('+ Aufbau')
    expect(w.get('[data-test="add-teardown"]').text()).toBe('+ Abbau')
  })
  it('edge buttons ask for the day before the first and after the last day; "+ Schicht" for its own day', async () => {
    const w = render(1)
    await w.get('[data-test="add-setup"]').trigger('click')
    await w.get('[data-test="add-teardown"]').trigger('click')
    await w.findAll('[data-test="add-shift"]')[2]!.trigger('click')
    expect(w.emitted('add')).toEqual([['2026-07-08'], ['2026-07-13'], ['2026-07-11']])
  })
  it('shows shifts with time, link target and the phase label of setup shifts only', () => {
    const w = render(1)
    const shifts = w.findAll('[data-test="shift"]')
    expect(shifts).toHaveLength(2)
    const a = w.get('[data-date="2026-07-10"] [data-test="shift"]')
    expect(a.attributes('href')).toBe('/manager/events/e1/slots/a')
    expect(a.text()).toContain('09:00–13:00')
    expect(a.find('[data-test="shift-label"]').exists()).toBe(false)
    expect(w.get('[data-date="2026-07-09"] [data-test="shift-label"]').text()).toBe('Aufbau')
    expect(w.get('[data-date="2026-07-09"] [data-test="day-label"]').text()).toBe('Aufbau')
  })
  it('has no previous button on the first and no next button on the last day', () => {
    const first = render(0)
    expect(first.find('[data-test="previous"]').exists()).toBe(false)
    expect(first.find('[data-test="next"]').exists()).toBe(true)
    const last = render(3)
    expect(last.find('[data-test="next"]').exists()).toBe(false)
    expect(last.find('[data-test="previous"]').exists()).toBe(true)
  })
})
