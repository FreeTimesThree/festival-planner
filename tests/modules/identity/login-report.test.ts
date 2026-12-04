import { afterAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { loginCode } from '../../../server/database/schema';
import { loginAbuseReport } from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createTestDb, withTransaction, type TestTx } from '../../helpers/db';

const db = createTestDb();
afterAll(() => db.$client.end());

const NOW = new Date();
const HOUR = 60 * 60_000;
const addr = () => `${randomUUID()}@example.test`;
const deps = { db, clock: () => NOW, limits: { ...IDENTITY_LIMITS } };

async function seed(address: string, codes: { attempts?: number, ageHours?: number, consumed?: boolean }[], target: TestTx = db) {
  await target.insert(loginCode).values(codes.map(c => ({
    address,
    codeHash: randomBytes(16).toString('hex'),
    attempts: c.attempts ?? 0,
    createdAt: new Date(NOW.getTime() - (c.ageHours ?? 1) * HOUR),
    expiresAt: new Date(NOW.getTime() - (c.ageHours ?? 1) * HOUR + 5 * 60_000),
    consumedAt: c.consumed ? NOW : null,
  })));
}

const mine = (report: Awaited<ReturnType<typeof loginAbuseReport>>, addresses: string[]) => ({
  locked: report.lockedAddresses.filter(r => addresses.includes(r.address)),
  busy: report.busyAddresses.filter(r => addresses.includes(r.address)),
});

describe('loginAbuseReport', () => {
  it('lists a locked address, not an address with three ordinary codes', async () => {
    const locked = addr();
    const ordinary = addr();
    await seed(locked, [{ attempts: 5 }, { attempts: 1 }]);
    await seed(ordinary, [{}, {}, { consumed: true }]);
    const report = await loginAbuseReport(deps);
    expect(mine(report, [locked, ordinary])).toEqual({
      locked: [{ address: locked, lockedCodes: 1, codesRequested: 2 }],
      busy: [],
    });
  });

  it('lists an address with four or more codes as busy', async () => {
    const busy = addr();
    await seed(busy, [{}, {}, {}, {}, {}]);
    const report = await loginAbuseReport(deps);
    expect(mine(report, [busy])).toEqual({ locked: [], busy: [{ address: busy, codesRequested: 5 }] });
  });

  it('ignores codes older than the window and single consumed logins', async () => {
    const old = addr();
    const single = addr();
    await seed(old, [{ attempts: 5, ageHours: 30 }, { ageHours: 30 }, { ageHours: 30 }, { ageHours: 30 }]);
    await seed(single, [{ consumed: true }]);
    const report = await loginAbuseReport(deps);
    expect(mine(report, [old, single])).toEqual({ locked: [], busy: [] });
    const narrow = await loginAbuseReport(deps, { hours: 2 });
    const recent = addr();
    await seed(recent, [{ attempts: 5, ageHours: 3 }]);
    expect(mine(narrow, [recent]).locked).toEqual([]);
    expect(mine(await loginAbuseReport(deps, { hours: 6 }), [recent]).locked).toHaveLength(1);
  });

  it('caps the window at the code retention', async () => {
    const old = addr();
    await seed(old, [{ attempts: 5, ageHours: 30 }]);
    const report = await loginAbuseReport(deps, { hours: 1000 });
    expect(NOW.getTime() - report.since.getTime()).toBe(24 * HOUR);
    expect(mine(report, [old]).locked).toEqual([]);
  });

  it('sorts by count and limits each list to 50 rows', async () => {
    // Rolled back, so the 60 extra rows never show up in other test files.
    await withTransaction(db.$client, async (tx) => {
      const small = addr();
      const bigger = addr();
      await seed(small, [{}, {}, {}, {}], tx);
      await seed(bigger, Array.from({ length: 7 }, () => ({})), tx);
      for (const a of Array.from({ length: 60 }, addr)) {
        await seed(a, [{ attempts: 5 }], tx);
      }
      const report = await loginAbuseReport({ ...deps, db: tx as unknown as typeof db });
      expect(report.lockedAddresses.length).toBe(50);
      const counts = report.busyAddresses.map(r => r.codesRequested);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
      const lockedCounts = report.lockedAddresses.map(r => r.lockedCodes);
      expect(lockedCounts).toEqual([...lockedCounts].sort((a, b) => b - a));
      const order = report.busyAddresses.map(r => r.address);
      expect(order.indexOf(bigger)).toBeGreaterThanOrEqual(0);
      if (order.includes(small)) {
        expect(order.indexOf(bigger)).toBeLessThan(order.indexOf(small));
      }
    });
  });

  it('changes no row', async () => {
    const a = addr();
    await seed(a, [{ attempts: 5 }, {}, {}, {}]);
    const before = await db.select().from(loginCode).where(eq(loginCode.address, a));
    await loginAbuseReport(deps);
    const after = await db.select().from(loginCode).where(inArray(loginCode.id, before.map(r => r.id)));
    expect(after.sort((x, y) => x.id.localeCompare(y.id))).toEqual(before.sort((x, y) => x.id.localeCompare(y.id)));
  });
});
