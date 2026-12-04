import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../../helpers/db';
import { createEvent, createPerson, createShift, createStation } from '../../helpers/factories';
import { getShift, lockPerson, lockShifts } from '#modules/assignments/outbound';

let db1: ReturnType<typeof createTestDb>;
let db2: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db1 = createTestDb();
  db2 = createTestDb();
});
afterAll(async () => {
  await db1.$client.end();
  await db2.$client.end();
});

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('lockPerson', () => {
  it('second transaction on the same person waits for the first commit, another person does not', async () => {
    await createEvent(db1);
    const p1 = await createPerson(db1);
    const p2 = await createPerson(db1);
    const HOLD = 400;
    let committedAt = 0;
    let secondAcquiredAt = 0;
    let otherAcquiredAt = 0;

    const first = db1.transaction(async (tx) => {
      await lockPerson(tx, p1.id);
      await sleep(HOLD);
      committedAt = Date.now();
    });
    await sleep(100);
    const second = db2.transaction(async (tx) => {
      await lockPerson(tx, p1.id);
      secondAcquiredAt = Date.now();
    });
    const other = db2.transaction(async (tx) => {
      await lockPerson(tx, p2.id);
      otherAcquiredAt = Date.now();
    });
    await Promise.all([first, second, other]);

    expect(secondAcquiredAt).toBeGreaterThanOrEqual(committedAt);
    expect(otherAcquiredAt).toBeLessThan(committedAt);
  });
});

describe('shift locks', () => {
  it('a key-share read blocks the shifts module (FOR UPDATE) but not the capacity lock of another sign-up', async () => {
    const event = await createEvent(db1);
    const station = await createStation(db1, { eventId: event.id });
    const shift = await createShift(db1, { eventId: event.id, stationId: station.id });
    const codeOf = async (query: ReturnType<typeof sql>) => {
      try {
        await db2.transaction(async tx => tx.execute(query));
        return 'free';
      }
      catch (error) {
        return (error as { cause?: { code?: string } }).cause?.code ?? String(error);
      }
    };

    await db1.transaction(async (tx) => {
      await getShift(tx, event.id, shift.id, { lock: 'key share' });
      expect(await codeOf(sql`select id from shift where id = ${shift.id} for update nowait`)).toBe('55P03');
      expect(await codeOf(sql`select id from shift where id = ${shift.id} for no key update nowait`)).toBe('free');
      // the holder itself can upgrade to the capacity lock
      expect(await lockShifts(tx, event.id, [shift.id])).toHaveLength(1);
      expect(await codeOf(sql`select id from shift where id = ${shift.id} for no key update nowait`)).toBe('55P03');
      expect(await codeOf(sql`select id from shift where id = ${shift.id} for key share nowait`)).toBe('free');
    });
  });
});
