import { describe, expect, it } from 'vitest'
import { CLIENT_ERROR_CODES, ERROR_CODE } from '#shared/domain'

const values: string[] = Object.values(ERROR_CODE)

describe('error code registry', () => {
  it('has no duplicate values', () => {
    expect(new Set(values).size).toBe(values.length)
  })

  it('uses lower snake case values', () => {
    for (const value of values) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/)
    }
  })

  it('names every key as the upper-case form of its value', () => {
    for (const [key, value] of Object.entries(ERROR_CODE)) {
      expect(key).toBe(value.toUpperCase())
    }
  })

  it('keeps client codes inside the registry without duplicates', () => {
    for (const code of CLIENT_ERROR_CODES) {
      expect(values).toContain(code)
    }
    expect(new Set(CLIENT_ERROR_CODES).size).toBe(CLIENT_ERROR_CODES.length)
  })
})
