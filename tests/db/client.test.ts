import { describe, expect, it } from 'vitest';
import { createPool } from '../../server/database/client';

const URL = 'postgres://u:p@localhost:1/none';

describe('createPool', () => {
  it('uses min 1, max 10 and a 10 s connection timeout by default', async () => {
    const pool = createPool({ DATABASE_URL: URL });
    try {
      expect(pool.options).toMatchObject({ min: 1, max: 10, connectionTimeoutMillis: 10_000 });
    }
    finally {
      await pool.end();
    }
  });

  it('takes min and max from the environment', async () => {
    const pool = createPool({ DATABASE_URL: URL, DATABASE_POOL_MIN: '1', DATABASE_POOL_MAX: '8' });
    try {
      expect(pool.options).toMatchObject({ min: 1, max: 8, connectionTimeoutMillis: 10_000 });
    }
    finally {
      await pool.end();
    }
  });
});
