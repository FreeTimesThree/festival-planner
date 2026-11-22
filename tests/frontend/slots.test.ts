import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ShiftDialog from '~/components/ShiftDialog.vue'
import type { SlotDto } from '~/composables/api-types'
import { slotInputSchema } from '#shared/schemas'
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control'
import { copyEndTime, newSlotValues, slotToFormValues, validateSlotForm, type SlotFormValues } from '~/utils/slot-form'

const t = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key)
const ZONE = 'Europe/Berlin'
const event = { id: 'e1', timezone: ZONE }

const slot = (over: Partial<SlotDto> = {}): SlotDto => ({
  id: 's1', name: '10.07.2026 9.00-13.00', startsAt: '2026-07-10T07:00:00.000Z', endsAt: '2026-07-10T11:00:00.000Z', ...over,
})

const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()
const copy = vi.fn()
vi.stubGlobal('useSlotApi', () => ({ create, update, remove, copy }))
vi.stubGlobal('useI18n', () => ({ locale: ref('de') }))

const render = (props: Record<string, unknown> = {}) =>
  mount(ShiftDialog, { props: { event, day: '2026-07-11', shifts: [], ...props }, global: { mocks: { $t: t } } })

describe('shift dialog', () => {
  it('opens prefilled from the day: date, 00:00, end empty (= 24:00) and the default name', () => {
    const wrapper = render()
    expect((wrapper.get('[data-test="date"]').element as HTMLInputElement).value).toBe('2026-07-11')
    expect((wrapper.get('[data-test="start-time"]').element as HTMLInputElement).value).toBe('00:00')
    expect((wrapper.get('[data-test="end-time"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('11.07.2026 0.00-24.00')
    expect(wrapper.find('[data-test="copy-offer"]').exists()).toBe(false)
  })

  it('updates an untouched name when date or times change, but not a hand-edited one', async () => {
    const wrapper = render()
    await wrapper.get('[data-test="date"]').setValue('2026-07-12')
    await wrapper.get('[data-test="start-time"]').setValue('09:00')
    await wrapper.get('[data-test="end-time"]').setValue('13:30')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('12.07.2026 9.00-13.30')
    await wrapper.get('[data-test="name"]').setValue('Morning')
    await wrapper.get('[data-test="start-time"]').setValue('10:00')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('Morning')
    await wrapper.get('[data-test="name"]').setValue('')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('12.07.2026 10.00-13.30')
  })

  it('creates with the instants in the event zone and emits saved; blocks an end before the start', async () => {
    create.mockResolvedValueOnce(slot())
    const wrapper = render()
    await wrapper.get('[data-test="end-time"]').setValue('00:00')
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="time-error"]').text()).toBe('shifts.error.endBeforeStart')
    await wrapper.get('[data-test="end-time"]').setValue('')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(create).toHaveBeenCalledWith('e1', { name: '11.07.2026 0.00-24.00', startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-11T22:00:00.000Z' })
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })

  it('cancels without saving', async () => {
    const wrapper = render()
    await wrapper.get('[data-test="cancel"]').trigger('click')
    expect(wrapper.emitted('cancelled')).toHaveLength(1)
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('offers shifts of other days for copying, prefills times and name, and saves with copy and copyStations true', async () => {
    copy.mockResolvedValueOnce(slot({ id: 's2' }))
    const other = slot()
    const renamed = slot({ id: 's3', name: 'Morning', startsAt: '2026-07-10T14:00:00.000Z', endsAt: '2026-07-10T18:00:00.000Z' })
    const sameDay = slot({ id: 's4', startsAt: '2026-07-11T07:00:00.000Z', endsAt: '2026-07-11T11:00:00.000Z' })
    const wrapper = render({ shifts: [other, renamed, sameDay] })
    expect(wrapper.findAll('[data-test="source"] option')).toHaveLength(3) // none + two other-day shifts
    await wrapper.get('[data-test="source"]').setValue('s1')
    expect(wrapper.get('[data-test="source-name"]').text()).toContain('10.07.2026 9.00-13.00')
    expect((wrapper.get('[data-test="start-time"]').element as HTMLInputElement).value).toBe('09:00')
    expect((wrapper.get('[data-test="end-time"]').element as HTMLInputElement).value).toBe('13:00')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('11.07.2026 9.00-13.00')
    expect((wrapper.get('[data-test="copy-stations"]').element as HTMLInputElement).checked).toBe(true)
    await wrapper.get('[data-test="date"]').setValue('2026-07-12')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('12.07.2026 9.00-13.00')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(copy).toHaveBeenCalledWith('e1', 's1', { targetStartsAt: '2026-07-12T07:00:00.000Z', name: '12.07.2026 9.00-13.00', copyStations: true })

    await wrapper.get('[data-test="source"]').setValue('s3')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('Morning')
  })

  it('copies without stations when the checkbox is cleared', async () => {
    copy.mockResolvedValueOnce(slot({ id: 's2' }))
    const wrapper = render({ shifts: [slot()] })
    await wrapper.get('[data-test="source"]').setValue('s1')
    await wrapper.get('[data-test="copy-stations"]').setValue(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(copy).toHaveBeenLastCalledWith('e1', 's1', expect.objectContaining({ copyStations: false }))
  })

  it('edits an existing shift with update, and shows the refusal of a change', async () => {
    update.mockRejectedValueOnce({ code: 'slot_change_conflict' })
    const wrapper = render({ shift: slot(), shifts: [slot(), slot({ id: 'x', startsAt: '2026-07-12T07:00:00.000Z' })] })
    expect(wrapper.find('[data-test="copy-offer"]').exists()).toBe(false)
    expect((wrapper.get('[data-test="start-time"]').element as HTMLInputElement).value).toBe('09:00')
    await wrapper.get('[data-test="end-time"]').setValue('14:00')
    expect((wrapper.get('[data-test="name"]').element as HTMLInputElement).value).toBe('10.07.2026 9.00-13.00')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith('e1', 's1', expect.objectContaining({ endsAt: '2026-07-10T12:00:00.000Z' }))
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.slot_change_conflict')
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('deletes only after the second click and shows a refusal', async () => {
    remove.mockRejectedValueOnce({ code: 'slot_has_assignments' })
    const wrapper = render({ shift: slot() })
    await wrapper.get('[data-test="delete"]').trigger('click')
    expect(remove).not.toHaveBeenCalled()
    await wrapper.get('[data-test="delete-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.slot_has_assignments')
    remove.mockResolvedValueOnce(undefined)
    await wrapper.get('[data-test="delete-confirm"]').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenLastCalledWith('e1', 's1')
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })
})

describe('shift form values', () => {
  it('maps stored shifts to form values and back (end at the next midnight = empty)', () => {
    expect(slotToFormValues(slot({ startsAt: '2026-07-10T22:00:00.000Z', endsAt: '2026-07-11T22:00:00.000Z' }), ZONE))
      .toMatchObject({ date: '2026-07-11', startTime: '00:00', endTime: '' })
    expect(newSlotValues('2026-07-11', 'en')).toEqual({ date: '2026-07-11', startTime: '00:00', endTime: '', name: '11/07/2026 0.00-24.00' })
  })

  it('keeps the length of the source for a copy, also over the clock change', () => {
    expect(copyEndTime(slot(), '2026-07-12', '09:00', ZONE)).toBe('13:00')
    // 2026-03-28 22:00-24:00 local source (2 h); the copy on the night of the change (2026-03-29) is 2 h long in real time
    const night = slot({ startsAt: '2026-03-28T21:00:00.000Z', endsAt: '2026-03-28T23:00:00.000Z' })
    expect(copyEndTime(night, '2026-03-29', '01:00', ZONE)).toBe('04:00')
    expect(copyEndTime(slot({ startsAt: '2026-07-10T20:00:00.000Z', endsAt: '2026-07-10T22:00:00.000Z' }), '2026-07-12', '22:00', ZONE)).toBe('')
  })
})

describe('dialog helper', () => {
  it('uses showModal and close when present, the open attribute otherwise', () => {
    const modal = {
      open: false,
      showModal: vi.fn(() => {
        modal.open = true
      }),
      close: vi.fn(() => {
        modal.open = false
      }),
    }
    openDialog(modal)
    openDialog(modal)
    expect(modal.showModal).toHaveBeenCalledTimes(1)
    closeDialog(modal)
    expect(modal.close).toHaveBeenCalledTimes(1)

    const plain = {
      open: false,
      setAttribute: vi.fn(() => {
        plain.open = true
      }),
      removeAttribute: vi.fn(() => {
        plain.open = false
      }),
    }
    openDialog(plain)
    expect(plain.setAttribute).toHaveBeenCalledWith('open', '')
    closeDialog(plain)
    expect(plain.removeAttribute).toHaveBeenCalledWith('open')
    expect(() => openDialog(null)).not.toThrow()
  })

  it('tells a backdrop click from a click inside', () => {
    const el = {}
    expect(isBackdropClick({ target: el, currentTarget: el })).toBe(true)
    expect(isBackdropClick({ target: {}, currentTarget: el })).toBe(false)
  })
})

describe('client validation against the shared schema', () => {
  const valid: SlotFormValues = { date: '2026-07-10', startTime: '09:00', endTime: '13:30', name: 'Morning' }
  const samples: SlotFormValues[] = [
    valid,
    { ...valid, name: '' },
    { ...valid, name: '   ' },
    { ...valid, name: 'x'.repeat(100) },
    { ...valid, name: 'x'.repeat(101) },
    { ...valid, endTime: '09:00' },
    { ...valid, endTime: '08:00' },
    { ...valid, endTime: '' },
    { ...valid, startTime: '', endTime: '' },
    { ...valid, startTime: '', endTime: '00:00' },
    { ...valid, startTime: '23:59', endTime: '' },
    { ...valid, date: '2026-03-29', startTime: '02:30', endTime: '03:30' },
    { ...valid, date: '2026-10-25', startTime: '02:00', endTime: '03:00' },
    { ...valid, date: '2026-12-31', endTime: '' },
    { ...valid, date: '' },
    { ...valid, date: '2026-13-40' },
  ]

  it.each(samples.map((s, i) => [i, s] as const))('sample %i gives the same verdict, body and messages as slotInputSchema', (_i, values) => {
    const mine = validateSlotForm(values, 'de', ZONE)
    // The schema receives the same body the form would send; for invalid dates a placeholder that fails the schema too.
    const body = mine.input ?? {
      name: values.name.trim() === '' ? 'default' : values.name,
      startsAt: mine.errors.endTime === 'endBeforeStart' ? shown(values, values.startTime || '00:00') : 'invalid',
      endsAt: mine.errors.endTime === 'endBeforeStart' ? shown(values, values.endTime || '24:00') : 'invalid',
    }
    const parsed = slotInputSchema.safeParse(body)
    expect(parsed.success).toBe(mine.input !== null)
    if (parsed.success) {
      expect(parsed.data.startsAt.toISOString()).toBe(mine.input!.startsAt)
      expect(parsed.data.endsAt.toISOString()).toBe(mine.input!.endsAt)
      return
    }
    const messages = parsed.error.issues.map(i => i.message.replace(/^slot\./, ''))
    if (mine.errors.name) expect(messages).toContain(mine.errors.name)
    if (mine.errors.endTime === 'endBeforeStart') expect(messages).toContain('endBeforeStart')
    if (mine.errors.date || mine.errors.startTime) expect(messages).toContain('dateTimeInvalid')
  })

  /** UTC instant string of local `date` + `time` for a comparison body (uses the validated result of the form). */
  function shown(values: SlotFormValues, time: string): string {
    const probe = validateSlotForm({ ...values, startTime: time === '24:00' ? '00:00' : time, endTime: '' }, 'de', ZONE).input
    const base = new Date(probe!.startsAt)
    return (time === '24:00' ? new Date(base.getTime() + 24 * 3600 * 1000) : base).toISOString()
  }
})
