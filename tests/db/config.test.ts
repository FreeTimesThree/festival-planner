import { describe, expect, it } from 'vitest';
import { readDatabaseConfig } from '../../server/database/config';

const URL = 'postgres://u:p@localhost:5432/db';

describe('readDatabaseConfig', () => {
  it('throws a clear error when DATABASE_URL is missing', () => {
    expect(() => readDatabaseConfig({})).toThrow(/DATABASE_URL is not set/);
  });

  it('throws when DATABASE_URL is empty or blank', () => {
    expect(() => readDatabaseConfig({ DATABASE_URL: '' })).toThrow(/DATABASE_URL is not set/);
    expect(() => readDatabaseConfig({ DATABASE_URL: '   ' })).toThrow(/DATABASE_URL is not set/);
  });

  it('defaults to a pool between 1 and 10', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL })).toEqual({ connectionString: URL, poolMin: 1, poolMax: 10 });
  });

  it('treats empty strings as unset', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MIN: '', DATABASE_POOL_MAX: ' ' })).toMatchObject({ poolMin: 1, poolMax: 10 });
  });

  it('reads valid minimum and maximum', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MIN: '1', DATABASE_POOL_MAX: '8' })).toMatchObject({ poolMin: 1, poolMax: 8 });
  });

  it('accepts DATABASE_POOL_MIN=0', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MIN: '0' }).poolMin).toBe(0);
  });

  it('keeps the default minimum of 1 for any valid maximum', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: '1' })).toMatchObject({ poolMin: 1, poolMax: 1 });
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: '2' })).toMatchObject({ poolMin: 1, poolMax: 2 });
  });

  it('rejects a minimum above the maximum and names both variables', () => {
    expect(() => readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MIN: '5', DATABASE_POOL_MAX: '4' })).toThrow(
      /DATABASE_POOL_MIN.*DATABASE_POOL_MAX/,
    );
  });

  it.each(['-1', '1.5', 'abc'])('rejects invalid DATABASE_POOL_MIN %s', (value) => {
    expect(() => readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MIN: value })).toThrow(/DATABASE_POOL_MIN/);
  });

  it('lets DATABASE_POOL_MAX override the default', () => {
    expect(readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: '12' }).poolMax).toBe(12);
  });

  it.each(['0', '-1', 'abc', '1.5'])('rejects invalid DATABASE_POOL_MAX %s', (value) => {
    expect(() => readDatabaseConfig({ DATABASE_URL: URL, DATABASE_POOL_MAX: value })).toThrow(
      /DATABASE_POOL_MAX/,
    );
  });
});
