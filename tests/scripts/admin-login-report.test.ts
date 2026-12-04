import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runLoginReport } from '../../scripts/lib/admin-login-report';
import { createTestDb, createTestPool } from '../helpers/db';

const db = createTestDb(2);
afterAll(() => db.$client.end());

const ENV = { DATABASE_URL: 'postgres://festival:s3cretPW@db.example.com:5432/festival_prod' };

function setup() {
  const out: string[] = [];
  const err: string[] = [];
  const createPool = vi.fn((_connectionString: string) => createTestPool(1));
  return { io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, out, err, createPool, deps: { createPool } };
}

const unique = () => `report.${randomBytes(6).toString('hex')}@example.org`;

async function seed(address: string, attempts: number[]) {
  for (const a of attempts) {
    await db.$client.query(
      `INSERT INTO login_code (address, code_hash, expires_at, attempts, created_at) VALUES ($1, $2, now() + interval '5 minutes', $3, now() - interval '1 hour')`,
      [address, randomBytes(12).toString('hex'), a],
    );
  }
}

describe('runLoginReport', () => {
  it('prints host and database but not the password, then the locked and busy addresses', async () => {
    const locked = unique();
    const busy = unique();
    const quiet = unique();
    // Large counts sort the rows to the top of the 50-row lists even when other test files add rows in parallel.
    await seed(locked, [5, 5, 5, 5, 5, 5, 5, 5]);
    await seed(busy, Array.from({ length: 60 }, () => 0));
    await seed(quiet, [0, 1]);
    const t = setup();
    expect(await runLoginReport([], ENV, t.io, t.deps)).toBe(0);
    const text = t.out.join('\n');
    expect(text).toContain('festival_prod on db.example.com');
    expect(text).not.toContain('s3cretPW');
    expect(text).toMatch(new RegExp(`${locked.replace('.', '\\.')}.*locked codes: 8.*codes requested: 8`));
    expect(text).toMatch(new RegExp(`${busy.replace('.', '\\.')}.*codes requested: 60`));
    expect(text).not.toContain(quiet);
    expect(t.err).toEqual([]);
  });

  it('accepts --hours N', async () => {
    const t = setup();
    expect(await runLoginReport(['--hours', '2'], ENV, t.io, t.deps)).toBe(0);
    expect(t.createPool).toHaveBeenCalledTimes(1);
  });

  it.each([[['--hours', '0']], [['--hours', '-3']], [['--hours', 'abc']], [['--hours', '1.5']], [['--hours']], [['--other']], [['--hours', '2', 'x']]])(
    'prints usage, exits 1 and does not connect for %j',
    async (argv) => {
      const t = setup();
      expect(await runLoginReport(argv, ENV, t.io, t.deps)).toBe(1);
      expect(t.err.join('\n')).toContain('Usage: pnpm admin:login-report');
      expect(t.createPool).not.toHaveBeenCalled();
    },
  );

  it('exits 1 without connecting when DATABASE_URL is missing', async () => {
    const t = setup();
    expect(await runLoginReport([], {}, t.io, t.deps)).toBe(1);
    expect(t.err.join('\n')).toContain('DATABASE_URL');
    expect(t.createPool).not.toHaveBeenCalled();
  });
});
