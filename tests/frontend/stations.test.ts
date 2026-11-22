import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ShiftView from '~/components/ShiftView.vue'
import StationAddDialog from '~/components/StationAddDialog.vue'
import type { EventDto, SlotDto, SlotStationDto, StationDto } from '~/composables/api-types'
import { requiredSchema, stationInputSchema } from '#shared/schemas'
import { availableStations, parseRequired, validateStationAdd, type StationAddValues } from '~/utils/station-form'

const t = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key)
const addStation = vi.fn()
const setRequired = vi.fn()
const removeStation = vi.fn()
const remove = vi.fn()
vi.stubGlobal('useSlotApi', () => ({ addStation, setRequired, removeStation, remove }))
vi.stubGlobal('useI18n', () => ({ locale: ref('de') }))

const event = {
  id: 'e1', name: 'Fest', startsAt: '2026-07-10T00:00:00.000Z', endsAt: '2026-07-12T00:00:00.000Z', timezone: 'Europe/Berlin',
} as EventDto
const shift: SlotDto = { id: 's1', name: 'Morning', startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T11:00:00.000Z', phase: 'setup' }
const station = (id: string, name: string, required: number | null, kind: StationDto['kind'] = 'normal'): SlotStationDto => ({
  id, name, kind, location: null, description: null, required, assignmentCount: 0,
})
const stations = { stations: [station('a', 'Bar', 3), station('b', 'Entry', 2)], floater: station('f', 'Floater', null, 'floater') }

const renderView = () =>
  mount(ShiftView, {
    props: { event, shift, shifts: [shift], stations, eventStations: [stations.stations[0]!, station('c', 'Kitchen', null)] },
    global: { mocks: { $t: t } },
  })

const values = (over: Partial<StationAddValues> = {}): StationAddValues => ({
  stationId: '', isNew: false, name: '', location: '', description: '', required: '1', ...over,
})

describe('shift view', () => {
  it('renders the shift, its stations with numbers and a floater row without a number', () => {
    const wrapper = renderView()
    expect(wrapper.get('[data-test="shift-times"]').text()).toBe('09:00–13:00')
    expect(wrapper.get('[data-test="shift-phase"]').text()).toBe('days.phase.setup')
    const rows = wrapper.findAll('[data-test="station-row"]')
    expect(rows.map(r => r.get('[data-test="station-name"]').text())).toEqual(['Bar', 'Entry'])
    expect(rows.map(r => (r.get('[data-test="required"]').element as HTMLInputElement).value)).toEqual(['3', '2'])
    const floater = wrapper.get('[data-test="floater-row"]')
    expect(floater.text()).toContain('stations.floater')
    expect(floater.find('input').exists()).toBe(false)
  })

  it('saves a changed number on confirm and shows the API refusal for a removal', async () => {
    const wrapper = renderView()
    const row = wrapper.findAll('[data-test="station-row"]')[0]!
    expect(row.get('[data-test="save-required"]').attributes('disabled')).toBeDefined()
    await row.get('[data-test="required"]').setValue('5')
    setRequired.mockResolvedValueOnce({})
    await row.get('form').trigger('submit')
    await flushPromises()
    expect(setRequired).toHaveBeenCalledWith('e1', 's1', 'a', 5)
    expect(wrapper.emitted('refresh')).toHaveLength(1)

    removeStation.mockRejectedValueOnce({ code: 'station_slot_has_assignments' })
    await row.get('[data-test="remove-station"]').trigger('click')
    await flushPromises()
    expect(row.get('[data-test="error"]').text()).toBe('errors.station_slot_has_assignments')
  })

  it('deletes the shift only after the built-in confirmation and shows a refusal', async () => {
    const wrapper = renderView()
    await wrapper.get('[data-test="delete-shift"]').trigger('click')
    expect(remove).not.toHaveBeenCalled()
    remove.mockRejectedValueOnce({ code: 'slot_has_assignments' })
    await wrapper.get('[data-test="delete-shift-confirm"]').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledWith('e1', 's1')
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.slot_has_assignments')
    expect(wrapper.emitted('deleted')).toBeUndefined()
  })
})

describe('add-station dialog', () => {
  const render = (available: StationDto[]) =>
    mount(StationAddDialog, { props: { eventId: 'e1', slotId: 's1', available }, global: { mocks: { $t: t } } })

  it('requires a number of at least 1 before saving', async () => {
    addStation.mockResolvedValueOnce(station('c', 'Kitchen', 4))
    const wrapper = render([station('c', 'Kitchen', null)])
    await wrapper.get('[data-test="existing"]').setValue('c')
    await wrapper.get('[data-test="required"]').setValue('0')
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="required-error"]').text()).toBe('stations.error.requiredTooLow')
    await wrapper.get('[data-test="required"]').setValue('')
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="required"]').setValue('4')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(addStation).toHaveBeenCalledWith('e1', 's1', { stationId: 'c', required: 4 })
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })

  it('switches to a new station and sends name, place and description', async () => {
    addStation.mockResolvedValueOnce(station('n', 'Info', 2))
    const wrapper = render([station('c', 'Kitchen', null)])
    await wrapper.get('[data-test="switch-new"]').trigger('click')
    await wrapper.get('[data-test="required"]').setValue('2')
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="name"]').setValue(' Info ')
    await wrapper.get('[data-test="location"]').setValue('Hall 1')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(addStation).toHaveBeenLastCalledWith('e1', 's1', { newStation: { name: 'Info', location: 'Hall 1' }, required: 2 })
  })
})

describe('station form validation', () => {
  it('lists only normal stations that are not in the shift yet', () => {
    const all = [station('a', 'Bar', null), station('c', 'Kitchen', null), station('f', 'Floater', null, 'floater')]
    expect(availableStations(all, [{ id: 'a' }]).map(s => s.id)).toEqual(['c'])
  })

  it('agrees with the shared schemas on the number', () => {
    for (const text of ['0', '1', '2', '1000', '1001', '-3', '1.5', '', 'abc', ' 7 ']) {
      const mine = parseRequired(text)
      const schema = requiredSchema.safeParse(text.trim() === '' ? Number.NaN : Number(text))
      expect('value' in mine, `required ${JSON.stringify(text)}`).toBe(schema.success)
    }
  })

  it('agrees with the shared schema on the new-station fields', () => {
    const samples = [
      { name: 'Bar', location: '', description: '' },
      { name: '  ', location: '', description: '' },
      { name: 'x'.repeat(100), location: 'y'.repeat(200), description: 'z'.repeat(2000) },
      { name: 'x'.repeat(101), location: '', description: '' },
      { name: 'Bar', location: 'y'.repeat(201), description: '' },
      { name: 'Bar', location: '', description: 'z'.repeat(2001) },
    ]
    for (const s of samples) {
      const mine = validateStationAdd(values({ isNew: true, ...s }))
      const schema = stationInputSchema.safeParse(s)
      expect(mine.input !== null, JSON.stringify(s).slice(0, 40)).toBe(schema.success)
    }
  })

  it('needs a chosen station in existing mode', () => {
    expect(validateStationAdd(values()).input).toBeNull()
    expect(validateStationAdd(values({ stationId: 'c', required: '3' })).input).toEqual({ stationId: 'c', required: 3 })
  })
})
