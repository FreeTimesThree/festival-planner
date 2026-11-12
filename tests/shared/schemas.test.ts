import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  assignmentInputSchema, requiredSchema, slotInputSchema, stationInputSchema, timezoneSchema,
} from '../../shared/schemas'
import type { SupportedZone } from '../../shared/time'

const UUID = '0196a8c4-7b1e-7d2a-9c3f-1a2b3c4d5e6f'

function issuesOf(result: { success: false, error: { issues: { path: PropertyKey[], message: string }[] } }) {
  return result.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message }))
}

describe('slotInputSchema', () => {
  const valid = { name: '  Aufbau  ', startsAt: '2026-07-10T08:00:00+02:00', endsAt: '2026-07-10T12:00:00Z' }

  it('parses valid input to Date objects and trims the name', () => {
    const result = slotInputSchema.parse(valid)
    expect(result.name).toBe('Aufbau')
    expect(result.startsAt).toBeInstanceOf(Date)
    expect(result.endsAt).toBeInstanceOf(Date)
    expect(result.startsAt.toISOString()).toBe('2026-07-10T06:00:00.000Z')
    expect(result.endsAt.toISOString()).toBe('2026-07-10T12:00:00.000Z')
  })

  it.each([
    ['equal', '2026-07-10T08:00:00Z', '2026-07-10T08:00:00Z'],
    ['before', '2026-07-10T08:00:00Z', '2026-07-10T07:00:00Z'],
  ])('end %s start fails with path endsAt', (_label, startsAt, endsAt) => {
    const result = slotInputSchema.safeParse({ ...valid, startsAt, endsAt })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(issuesOf(result)).toEqual([{ path: 'endsAt', message: 'slot.endBeforeStart' }])
  })

  it('rejects an invalid ISO string', () => {
    expect(slotInputSchema.safeParse({ ...valid, startsAt: 'tomorrow morning' }).success).toBe(false)
  })

  it('rejects a date-time without offset', () => {
    expect(slotInputSchema.safeParse({ ...valid, startsAt: '2026-07-10T08:00:00' }).success).toBe(false)
  })

  it.each(['', '   '])('rejects empty or whitespace-only name %j', (name) => {
    expect(slotInputSchema.safeParse({ ...valid, name }).success).toBe(false)
  })

  it('accepts a name of 100 characters and rejects 101', () => {
    expect(slotInputSchema.safeParse({ ...valid, name: 'a'.repeat(100) }).success).toBe(true)
    expect(slotInputSchema.safeParse({ ...valid, name: 'a'.repeat(101) }).success).toBe(false)
  })
})

describe('stationInputSchema', () => {
  it('rejects a whitespace-only name', () => {
    expect(stationInputSchema.safeParse({ name: '   ' }).success).toBe(false)
  })

  it('turns an empty location into undefined', () => {
    expect(stationInputSchema.parse({ name: 'Kasse', location: '' }).location).toBeUndefined()
    expect(stationInputSchema.parse({ name: 'Kasse', location: '   ' }).location).toBeUndefined()
  })

  it('keeps a trimmed location and enforces the 200 character limit', () => {
    expect(stationInputSchema.parse({ name: 'Kasse', location: ' Zelt 3 ' }).location).toBe('Zelt 3')
    expect(stationInputSchema.safeParse({ name: 'Kasse', location: 'x'.repeat(201) }).success).toBe(false)
  })

  it('allows omitting location', () => {
    expect(stationInputSchema.parse({ name: 'Kasse' }).location).toBeUndefined()
  })
})

describe('requiredSchema', () => {
  it.each([0, -1, 1.5, '2', 1001])('rejects %j', (value) => {
    expect(requiredSchema.safeParse(value).success).toBe(false)
  })

  it.each([1, 1000])('accepts %j', (value) => {
    expect(requiredSchema.safeParse(value).success).toBe(true)
  })
})

describe('timezoneSchema', () => {
  it('accepts Europe/Berlin', () => {
    expect(timezoneSchema.parse('Europe/Berlin')).toBe('Europe/Berlin')
  })

  it.each(['Mars/Olympus', 'America/New_York'])('rejects %s (not in ZONES)', (zone) => {
    expect(timezoneSchema.safeParse(zone).success).toBe(false)
  })

  it('defaults to Europe/Berlin when undefined', () => {
    expect(timezoneSchema.parse(undefined)).toBe('Europe/Berlin')
  })

  it('infers SupportedZone', () => {
    expectTypeOf<ReturnType<typeof timezoneSchema.parse>>().toEqualTypeOf<SupportedZone>()
  })
})

describe('assignmentInputSchema', () => {
  it('accepts UUID ids', () => {
    expect(assignmentInputSchema.safeParse({ slotId: UUID, stationId: UUID }).success).toBe(true)
  })

  it('rejects non-UUID ids', () => {
    expect(assignmentInputSchema.safeParse({ slotId: 'slot-1', stationId: UUID }).success).toBe(false)
    expect(assignmentInputSchema.safeParse({ slotId: UUID, stationId: 'station-1' }).success).toBe(false)
  })
})
