import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { loginCode, ownerAllowlist, person, platformAdmin } from '../../../server/database/schema';
import { ensurePeople, requestCode, settlePendingMail, type IdentityDeps } from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createRateLimiter } from '#modules/identity/entities';
import { MAIL_STATUS } from '#modules/messaging';
import { createTestDb } from '../../helpers/db';
import { createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';
import { noLoginMailCap } from '../../helpers/login-mails';

const db = createTestDb(6);
afterAll(() => db.$client.end());

const addr = () => `${randomUUID()}@example.test`;
const personRows = (addresses: string[]) => db.select().from(person).where(inArray(person.email, addresses));

describe('ensurePeople', () => {
  it('creates people with null name, keeps existing ones, is idempotent', async () => {
    const existing = addr();
    const fresh = [addr(), addr()];
    const old = await createPerson(db, { email: existing, name: 'Erika' });

    const first = await db.transaction(tx => ensurePeople(tx, [existing, ...fresh, fresh[0]!]));
    expect(first.size).toBe(3);
    expect(first.get(existing)).toBe(old.id);

    const rows = await personRows([existing, ...fresh]);
    expect(rows).toHaveLength(3);
    expect(rows.find(r => r.email === existing)!.name).toBe('Erika');
    for (const a of fresh) {
      expect(rows.find(r => r.email === a)!.name).toBeNull();
    }

    const second = await db.transaction(tx => ensurePeople(tx, [existing, ...fresh]));
    expect(second).toEqual(first);
    expect(await db.transaction(tx => ensurePeople(tx, []))).toEqual(new Map());
  });

  it('creates no allowlist or admin rows', async () => {
    const a = addr();
    await db.transaction(tx => ensurePeople(tx, [a]));
    expect(await db.select().from(ownerAllowlist).where(eq(ownerAllowlist.email, a))).toHaveLength(0);
    expect(await db.select().from(platformAdmin).where(eq(platformAdmin.email, a))).toHaveLength(0);
  });

  it('parallel calls with the same addresses end with one row each', async () => {
    const list = [addr(), addr(), addr()];
    const results = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      db.transaction(tx => ensurePeople(tx, i % 2 ? [...list].reverse() : list))));
    expect(await personRows(list)).toHaveLength(3);
    for (const r of results) {
      expect(r).toEqual(results[0]);
    }
  });

  it('stores 1000 addresses completely', async () => {
    const list = Array.from({ length: 1000 }, addr);
    const ids = await db.transaction(tx => ensurePeople(tx, list));
    expect(ids.size).toBe(1000);
    expect(new Set(ids.values()).size).toBe(1000);
    expect(await personRows(list)).toHaveLength(1000);
  });

  it('an ensured address counts as known for login codes, an unknown one does not', async () => {
    const known = addr();
    const unknown = addr();
    await db.transaction(tx => ensurePeople(tx, [known]));
    const deps: IdentityDeps = {
      db,
      clock: () => new Date('2026-06-01T12:00:00Z'),
      mailer: { send: async () => ({ status: MAIL_STATUS.SENT }) },
      limiter: createRateLimiter(() => new Date('2026-06-01T12:00:00Z')),
      loginMails: noLoginMailCap,
      signals: createRecordingSignals(),
      secret: 'test-secret',
      limits: { ...IDENTITY_LIMITS },
      baseUrl: 'https://example.test',
      random: () => new Uint8Array(8).fill(1),
      sleep: async () => {},
    };
    await requestCode(deps, { ip: null, address: known });
    await requestCode(deps, { ip: null, address: unknown });
    await settlePendingMail();
    expect(await db.select().from(loginCode).where(eq(loginCode.address, known))).toHaveLength(1);
    expect(await db.select().from(loginCode).where(eq(loginCode.address, unknown))).toHaveLength(0);
  });
});
