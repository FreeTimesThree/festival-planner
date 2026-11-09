import { describe, expect, it } from 'vitest'
import { readDatabaseConfig } from '../../server/database/config'

const URL = 'postgres://u:p@localhost:5432/db'

describe('readDatabaseConfig', () => {
  it('throws a clear error when DATABASE_URL is missing', () => {
    expect(() => readDatabaseConfig({})).toThrow(/DATABASE_URL is not set/)
  })

  it('throws when DATABASE_URL is empty or blank', () => {
    expect(() => readDatabaseConfig({ DATABASE_URL: '' })).toThrow(/DATABASE_URL is not set/)
    expect(() => readDatabaseConfig({ DATABASE_URL: '   ' })).toThrow(/DATABASE_URL is not set/)
  })

  it('defaults DATABASE_POOL_MAX to 5', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL })).toEqual({ connectionString: URL, poolMax: 5 })
  })

  it('lets DATABASE_POOL_MAX override the default', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: '12' }).poolMax).toBe(12)
  })

  it.each(['0', '-1', 'abc', '1.5'])('rejects invalid DATABASE_POOL_MAX %s', (value) => {
    expect(() => readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: value })).toThrow(
      /DATABASE_POOL_MAX/,
    )
  })
})
