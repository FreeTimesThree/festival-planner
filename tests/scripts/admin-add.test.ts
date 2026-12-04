import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runAdminAdd } from '../../scripts/lib/admin-add';
import type { AdminAddIo } from '../../scripts/lib/admin-add';
import { createTestDb, createTestPool } from '../helpers/db';

const db = createTestDb(2);
afterAll(() => db.$client.end());

const LOCAL_ENV = { DATABASE_URL: 'postgres://festival:s3cretPW@localhost:5432/festival_dev' };
const REMOTE_ENV = { DATABASE_URL: 'postgres://festival:s3cretPW@db.example.com:5432/festival_prod' };

function setup(answer = false) {
  const out: string[] = [];
  const err: string[] = [];
  const confirm = vi.fn(async (_question: string) => answer);
  const io: AdminAddIo = { confirm, out: l => out.push(l), err: l => err.push(l) };
  // Every pool goes to the per-run test schema; the spy proves whether a connection was requested.
  const createPool = vi.fn((_connectionString: string) => createTestPool(1));
  return { io, out, err, confirm, createPool, deps: { createPool } };
}

const uniqueAddress = (prefix = 'Admin') => `${prefix}.${randomBytes(6).toString('hex')}@Example.org`;
const rowsFor = async (email: string) =>
  (await db.$client.query('SELECT email FROM platform_admin WHERE email = $1', [email.toLowerCase()])).rows;

describe('runAdminAdd', () => {
  it('inserts a lower-cased address, is idempotent and adds a second address', async () => {
    const first = uniqueAddress();
    const second = uniqueAddress('Other');
    const a = setup();
    expect(await runAdminAdd([first], LOCAL_ENV, a.io, a.deps)).toBe(0);
    expect(await rowsFor(first)).toEqual([{ email: first.toLowerCase() }]);
    expect(a.out.join('\n')).toContain('is now admin');

    const b = setup();
    expect(await runAdminAdd([first], LOCAL_ENV, b.io, b.deps)).toBe(0);
    expect(await rowsFor(first)).toHaveLength(1);
    expect(b.out.join('\n')).toContain('already admin');

    const c = setup();
    expect(await runAdminAdd([second], LOCAL_ENV, c.io, c.deps)).toBe(0);
    expect(await rowsFor(second)).toHaveLength(1);
    expect(await rowsFor(first)).toHaveLength(1);
  });

  it.each([[[]], [['not-an-address']], [['a@example.org', 'b@example.org']], [['--yes']]])(
    'prints usage, exits 1 and does not connect for arguments %j',
    async (argv) => {
      const t = setup();
      expect(await runAdminAdd(argv, LOCAL_ENV, t.io, t.deps)).toBe(1);
      expect(t.err.join('\n')).toContain('Usage: pnpm admin:add');
      // `createPool` is the only way to the database, so no call means nothing can have been inserted.
      // (A table-wide row count would be flaky: other test files add platform admins in parallel.)
      expect(t.createPool).not.toHaveBeenCalled();
    },
  );

  it('prints usage and exits 1 for --help', async () => {
    const t = setup();
    expect(await runAdminAdd(['--help'], LOCAL_ENV, t.io, t.deps)).toBe(1);
    expect(t.err.join('\n')).toContain('Usage: pnpm admin:add');
    expect(t.createPool).not.toHaveBeenCalled();
  });

  it('exits 1 without connecting when DATABASE_URL is missing', async () => {
    const t = setup();
    expect(await runAdminAdd([uniqueAddress()], {}, t.io, t.deps)).toBe(1);
    expect(t.err.join('\n')).toContain('DATABASE_URL');
    expect(t.createPool).not.toHaveBeenCalled();
  });

  it('does not ask for a local host', async () => {
    for (const host of ['localhost', '127.0.0.1']) {
      const t = setup();
      const env = { DATABASE_URL: `postgres://u:pw@${host}:5432/d` };
      expect(await runAdminAdd([uniqueAddress()], env, t.io, t.deps)).toBe(0);
      expect(t.confirm).not.toHaveBeenCalled();
    }
  });

  it('refused confirmation for a remote host exits 1 without connecting or inserting', async () => {
    const email = uniqueAddress();
    const t = setup(false);
    expect(await runAdminAdd([email], REMOTE_ENV, t.io, t.deps)).toBe(1);
    expect(t.confirm).toHaveBeenCalledTimes(1);
    expect(t.confirm.mock.calls[0]![0]).toContain('db.example.com');
    expect(t.createPool).not.toHaveBeenCalled();
    expect(await rowsFor(email)).toHaveLength(0);
  });

  it('inserts for a remote host after a yes answer, and with --yes before or after the address', async () => {
    const viaAnswer = uniqueAddress();
    const t1 = setup(true);
    expect(await runAdminAdd([viaAnswer], REMOTE_ENV, t1.io, t1.deps)).toBe(0);
    expect(t1.confirm).toHaveBeenCalledTimes(1);
    expect(await rowsFor(viaAnswer)).toHaveLength(1);

    for (const build of [(e: string) => ['--yes', e], (e: string) => [e, '--yes']]) {
      const email = uniqueAddress();
      const t = setup(false);
      expect(await runAdminAdd(build(email), REMOTE_ENV, t.io, t.deps)).toBe(0);
      expect(t.confirm).not.toHaveBeenCalled();
      expect(t.createPool).toHaveBeenCalledTimes(1);
      expect(await rowsFor(email)).toHaveLength(1);
    }
  });

  it('prints host and database but never the password, user or raw URL', async () => {
    const t = setup(true);
    await runAdminAdd([uniqueAddress()], REMOTE_ENV, t.io, t.deps);
    const printed = [...t.out, ...t.err, ...t.confirm.mock.calls.map(c => c[0])].join('\n');
    expect(printed).toContain('db.example.com');
    expect(printed).toContain('festival_prod');
    expect(printed).not.toContain('s3cretPW');
    expect(printed).not.toContain('postgres://');
  });
});
