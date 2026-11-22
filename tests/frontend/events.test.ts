import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import EventList from '~/components/EventList.vue'
import type { EventDto } from '~/composables/api-types'
import { eventInputSchema } from '#shared/schemas'
import { createEventForm, validateEventForm, type EventFormValues } from '~/utils/event-form'
import { eventDateRange } from '~/utils/event-list'

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }
const t = (key: string) => key

const event = (over: Partial<EventDto> = {}): EventDto => ({
  id: 'e1', name: 'Bike Fest', startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z',
  timezone: 'Europe/Berlin', status: 'concept', locales: ['de'], defaultLocale: 'de', isManager: true, isOwner: false, ...over,
})

const valid: EventFormValues = { name: 'Bike Fest', startDate: '2026-07-10', endDate: '2026-07-12', locales: ['de', 'en'], defaultLocale: 'de' }

describe('event list', () => {
  const render = (events: EventDto[]) => mount(EventList, { props: { events, locale: 'de' }, global: { mocks: { $t: t }, stubs: { NuxtLink } } })

  it('renders entries with dates in the event zone, status, role and a link', () => {
    const wrapper = render([event(), event({ id: 'e2', name: 'Night', isOwner: true, status: 'ongoing' })])
    const entries = wrapper.findAll('[data-test="event"]')
    expect(entries).toHaveLength(2)
    expect(entries[0]!.text()).toContain('Bike Fest')
    expect(entries[0]!.text()).toContain('10.07.2026 – 12.07.2026')
    expect(entries[0]!.text()).toContain('events.status.concept')
    expect(entries[0]!.text()).toContain('events.role.manager')
    expect(entries[1]!.text()).toContain('events.role.owner')
    expect(entries[0]!.get('a').attributes('href')).toBe('/manager/events/e1')
  })

  it('shows the empty state without events', () => {
    const wrapper = render([])
    expect(wrapper.get('[data-test="empty"]').text()).toBe('events.empty')
    expect(wrapper.find('[data-test="event"]').exists()).toBe(false)
  })

  it('shows a one-day event as one date', () => {
    expect(eventDateRange(event({ endsAt: '2026-07-10T22:00:00.000Z' }), 'de')).toBe('10.07.2026')
  })
})

describe('create form validation', () => {
  it('builds start and end instants in Europe/Berlin (end = end of the last day)', () => {
    const { input, errors } = validateEventForm(valid)
    expect(errors).toEqual({})
    expect(input).toMatchObject({ startsAt: '2026-07-09T22:00:00.000Z', endsAt: '2026-07-12T22:00:00.000Z' })
  })

  it('accepts a one-day event and rejects an end day before the start day', () => {
    expect(validateEventForm({ ...valid, endDate: '2026-07-10' }).input).not.toBeNull()
    expect(validateEventForm({ ...valid, endDate: '2026-07-09' }).errors.endDate).toBe('endBeforeStart')
  })

  it('rejects empty name, missing dates and no language', () => {
    expect(validateEventForm({ ...valid, name: '  ' }).errors.name).toBe('nameRequired')
    expect(validateEventForm({ ...valid, startDate: '' }).errors.startDate).toBe('dateTimeInvalid')
    expect(validateEventForm({ ...valid, locales: [] }).errors.locales).toBe('localesRequired')
  })

  it('rejects a default language outside the chosen ones', () => {
    expect(validateEventForm({ ...valid, locales: ['de'], defaultLocale: 'en' }).errors.defaultLocale).toBe('defaultLocaleNotInLocales')
  })
})

describe('create form flow', () => {
  it('cannot save until name and dates are valid, then posts the body and returns the id', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'new1' })
    const flow = createEventForm({ create })
    expect(flow.canSave.value).toBe(false)
    flow.values.name = 'Bike Fest'
    flow.values.startDate = '2026-07-10'
    expect(flow.canSave.value).toBe(false)
    flow.values.endDate = '2026-07-12'
    expect(flow.canSave.value).toBe(true)

    expect(await flow.save()).toBe('new1')
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bike Fest', startsAt: '2026-07-09T22:00:00.000Z' }))
  })

  it('moves the default language when its checkbox is cleared', () => {
    const flow = createEventForm({ create: vi.fn() })
    flow.toggleLocale('de', false)
    expect(flow.values.locales).toEqual(['en'])
    expect(flow.values.defaultLocale).toBe('en')
    flow.toggleLocale('en', false)
    expect(flow.canSave.value).toBe(false)
  })

  it('maps a refusal to the forbidden message and does not send an invalid form', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'forbidden' })
    const flow = createEventForm({ create })
    expect(await flow.save()).toBeNull()
    expect(create).not.toHaveBeenCalled()
    Object.assign(flow.values, valid)
    expect(await flow.save()).toBeNull()
    expect(flow.errorKey.value).toBe('errors.forbidden')
  })
})

describe('client validation against the shared schema', () => {
  const FIELD = { name: 'name', startsAt: 'startDate', endsAt: 'endDate', locales: 'locales', defaultLocale: 'defaultLocale' } as const

  const samples: EventFormValues[] = [
    valid,
    { ...valid, endDate: '2026-07-10' },
    { ...valid, endDate: '2026-07-09' },
    { ...valid, name: '' },
    { ...valid, name: '   ' },
    { ...valid, name: 'x'.repeat(100) },
    { ...valid, name: 'x'.repeat(101) },
    { ...valid, startDate: '' },
    { ...valid, endDate: '' },
    { ...valid, locales: [] },
    { ...valid, locales: ['de'], defaultLocale: 'en' },
    { ...valid, locales: ['de', 'de'] },
    { ...valid, locales: ['fr' as 'de'] },
    { ...valid, defaultLocale: 'fr' as 'de' },
    { ...valid, name: '', endDate: '2026-07-09', locales: [] },
    { ...valid, startDate: '2026-03-29', endDate: '2026-03-29' },
    { ...valid, startDate: '2026-12-31', endDate: '2027-01-01' },
  ]

  it.each(samples.map((s, i) => [i, s] as const))('sample %i gives the same verdict, body and messages as eventInputSchema', (_i, values) => {
    const mine = validateEventForm(values)
    const body = mine.input ?? {
      name: values.name,
      startsAt: values.startDate ? `${values.startDate}T00:00:00.000Z` : '',
      endsAt: values.endDate ? `${values.endDate}T00:00:00.000Z` : '',
      locales: values.locales,
      defaultLocale: values.defaultLocale,
    }
    const parsed = eventInputSchema.safeParse(body)
    expect(parsed.success).toBe(mine.input !== null)
    if (parsed.success) {
      expect(parsed.data.startsAt.toISOString()).toBe(mine.input!.startsAt)
      expect(parsed.data.locales).toEqual(mine.input!.locales)
      return
    }
    const theirs: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const field = FIELD[String(issue.path[0]) as keyof typeof FIELD]
      if (!theirs[field]) theirs[field] = issue.message.replace(/^event\./, '')
    }
    // Date fields: the schema sees the placeholder instants above, so only compare the other fields' messages and the date ones when empty.
    for (const field of ['name', 'locales', 'defaultLocale'] as const) expect(mine.errors[field]).toBe(theirs[field])
    if (!values.startDate) expect(mine.errors.startDate).toBe(theirs.startDate)
    if (!values.endDate || mine.errors.endDate === 'endBeforeStart') expect(mine.errors.endDate).toBe(theirs.endDate)
  })
})
