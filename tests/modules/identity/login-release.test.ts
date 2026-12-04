import { afterAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, or } from 'drizzle-orm';
import { loginCode, loginRelease, ownerAllowlist, platformAdmin, session } from '../../../server/database/schema';
import { MAIL_STATUS, type MailMessage, type Mailer } from '#modules/messaging';
import {
  ForbiddenError, getLoginStatus, LOGIN_STATUS, releaseAddressLogin, releaseMemberLogin, releaseNetworks, requestCode,
  settlePendingMail, TooManyRequestsError, verifyCode, VERIFY_FAILURE, type IdentityDeps,
} from '#modules/identity';
import { IDENTITY_LIMITS } from '#modules/identity/config';
import { createRateLimiter } from '#modules/identity/entities';
import { createTestDb } from '../../helpers/db';
import { createEvent, createMember, createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';
import { noLoginMailCap } from '../../helpers/login-mails';

const db = createTestDb();
afterAll(() => db.$client.end());

const T0 = new Date('2026-06-01T12:00:00Z');
const MIN = 60_000;

function setup(limits: Partial<IdentityDeps['limits']> = {}) {
  let now = T0;
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return { status: MAIL_STATUS.SENT };
    },
  };
  const signals = createRecordingSignals();
  const deps: IdentityDeps = {
    db,
    clock: () => now,
    mailer,
    limiter: createRateLimiter(() => now),
    loginMails: noLoginMailCap,
    signals,
    secret: 'test-secret',
    limits: { ...IDENTITY_LIMITS, ...limits },
    baseUrl: 'https://example.test',
    random: n => new Uint8Array(randomBytes(n)),
    sleep: async () => {},
  };
  return {
    deps,
    sent,
    signals,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    async request(address: string, ip: string | null = null) {
      const result = await requestCode(deps, { ip, address });
      await settlePendingMail();
      return result;
    },
    async lock(address: string) {
      await this.request(address);
      for (let i = 0; i < IDENTITY_LIMITS.maxAttempts; i++) {
        expect(await verifyCode(deps, { address, code: '00000000', ip: null })).toMatchObject({ ok: false, reason: VERIFY_FAILURE.WRONG_CODE });
      }
    },
  };
}

/** Event with an owner member, a manager, a plain member and a target member. */
async function world() {
  const ev = await createEvent(db);
  const [owner, manager, helper, target] = await Promise.all([
    createMember(db, ev, { isOwner: true }),
    createMember(db, ev, { isManager: true }),
    createMember(db, ev),
    createMember(db, ev),
  ]);
  return { ev, owner, manager, helper, target };
}

const releaseRows = (personId: string) => db.select().from(loginRelease).where(eq(loginRelease.personId, personId));
const rowsOf = (...ids: string[]) => db.select().from(loginRelease).where(or(...ids.map(id => eq(loginRelease.actorId, id))));

async function makeAdmin() {
  const admin = await createPerson(db);
  await db.insert(platformAdmin).values({ email: admin.email });
  return admin;
}

describe('releaseMemberLogin', () => {
  it('releases a locked member at once: new request is accepted and mailed, one log row', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    await s.lock(target.email);
    expect(s.sent).toHaveLength(1);
    await expect(s.request(target.email)).rejects.toBeInstanceOf(TooManyRequestsError);

    await releaseMemberLogin(s.deps, { actorId: manager.id, eventId: ev.id, personId: target.id });
    await expect(s.request(target.email)).resolves.toEqual({ accepted: true });
    expect(s.sent).toHaveLength(2);
    const rows = await releaseRows(target.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: manager.id, personId: target.id });
    expect(rows[0]!.releasedAt).toEqual(T0);
    // A release records no abuse signal beyond the ones of the setup (the lock).
    expect(s.signals.signals().filter(x => x === 'request_limited')).toHaveLength(1);
  });

  it('an owner can release', async () => {
    const { ev, owner, target } = await world();
    const s = setup();
    await s.lock(target.email);
    await releaseMemberLogin(s.deps, { actorId: owner.id, eventId: ev.id, personId: target.id });
    expect(await rowsOf(owner.id)).toHaveLength(1);
  });

  it('resets pause, hourly and mail counters of the address', async () => {
    const { ev, manager, target } = await world();
    const s = setup({ requestsPerAddressPerHour: 4 });
    // Pause.
    await s.request(target.email);
    await expect(s.request(target.email)).rejects.toBeInstanceOf(TooManyRequestsError);
    // Mail cap: 3 mails fit, the 4th request is accepted but sends nothing.
    s.advance(3 * MIN);
    await s.request(target.email);
    s.advance(3 * MIN);
    await s.request(target.email);
    expect(s.sent).toHaveLength(3);
    s.advance(3 * MIN);
    await s.request(target.email);
    expect(s.sent).toHaveLength(3);
    // Hourly: 4 allowed, the 5th refused.
    s.advance(3 * MIN);
    await expect(s.request(target.email)).rejects.toBeInstanceOf(TooManyRequestsError);

    await releaseMemberLogin(s.deps, { actorId: manager.id, eventId: ev.id, personId: target.id });
    await s.request(target.email);
    expect(s.sent).toHaveLength(4);
    await expect(s.request(target.email)).rejects.toBeInstanceOf(TooManyRequestsError);
  });

  it('denies every other case with the same error and writes no row', async () => {
    const { ev, helper, target } = await world();
    const other = await world();
    const outsider = await createPerson(db);
    const s = setup();
    const attempts = [
      { actorId: helper.id, eventId: ev.id, personId: target.id },
      { actorId: other.manager.id, eventId: ev.id, personId: target.id },
      { actorId: other.owner.id, eventId: ev.id, personId: target.id },
      { actorId: (await createMember(db, ev, { isManager: true })).id, eventId: ev.id, personId: outsider.id },
      { actorId: (await createMember(db, ev, { isManager: true })).id, eventId: ev.id, personId: other.target.id },
      { actorId: (await createMember(db, ev, { isManager: true })).id, eventId: ev.id, personId: randomUUID() },
      { actorId: (await createMember(db, ev, { isManager: true })).id, eventId: ev.id, personId: 'not-a-uuid' },
      { actorId: randomUUID(), eventId: ev.id, personId: target.id },
    ];
    const errors: unknown[] = [];
    for (const input of attempts) {
      await releaseMemberLogin(s.deps, input).catch(e => errors.push(e));
      await getLoginStatus(s.deps, input).catch(() => undefined);
    }
    expect(errors).toHaveLength(attempts.length);
    for (const e of errors) {
      expect(e).toBeInstanceOf(ForbiddenError);
      expect((e as Error).message).toBe('Forbidden');
    }
    expect(await releaseRows(target.id)).toHaveLength(0);
    expect(await releaseRows(outsider.id)).toHaveLength(0);
    expect(await releaseRows(other.target.id)).toHaveLength(0);
  });

  it('keeps sessions untouched', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    await db.insert(session).values({ personId: target.id, tokenHash: randomUUID(), createdAt: T0, lastActiveAt: T0 });
    const before = await db.select().from(session).where(eq(session.personId, target.id));
    await releaseMemberLogin(s.deps, { actorId: manager.id, eventId: ev.id, personId: target.id });
    expect(await db.select().from(session).where(eq(session.personId, target.id))).toEqual(before);
  });

  it('a failing log write rolls back the invalidation and resets no counter', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    await s.request(target.email);
    // Pause is active; an unknown actor id in the database path cannot be forged through the service,
    // so make the clock throw inside the transaction instead.
    const broken = {
      ...s.deps,
      clock: (): Date => {
        throw new Error('boom');
      },
    };
    await expect(releaseMemberLogin(broken, { actorId: manager.id, eventId: ev.id, personId: target.id })).rejects.toThrow('boom');
    const [code] = await db.select().from(loginCode).where(eq(loginCode.address, target.email));
    expect(code!.invalidatedAt).toBeNull();
    await expect(s.request(target.email)).rejects.toBeInstanceOf(TooManyRequestsError);
    expect(await releaseRows(target.id)).toHaveLength(0);
  });
});

describe('releaseAddressLogin', () => {
  it('lets a platform admin release a person by address (any case)', async () => {
    const admin = await makeAdmin();
    const target = await createPerson(db);
    const s = setup();
    await s.lock(target.email);
    await releaseAddressLogin(s.deps, { actorId: admin.id, address: ` ${target.email.toUpperCase()} ` });
    await s.request(target.email);
    expect(s.sent).toHaveLength(2);
    const rows = await releaseRows(target.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorId).toBe(admin.id);
  });

  it('works for an allowlisted address without a person; the row has no person', async () => {
    const admin = await makeAdmin();
    const address = `${randomUUID()}@example.test`;
    await db.insert(ownerAllowlist).values({ email: address });
    const s = setup();
    await s.request(address);
    await expect(s.request(address)).rejects.toBeInstanceOf(TooManyRequestsError);
    await releaseAddressLogin(s.deps, { actorId: admin.id, address });
    await s.request(address);
    expect(s.sent).toHaveLength(2);
    const rows = await rowsOf(admin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.personId).toBeNull();
  });

  it('is forbidden for a non-admin (also a manager) and writes no row', async () => {
    const { manager, target } = await world();
    const s = setup();
    await expect(releaseAddressLogin(s.deps, { actorId: manager.id, address: target.email })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowsOf(manager.id)).toHaveLength(0);
  });
});

describe('releaseNetworks', () => {
  it('clears ip and verifyfail keys, not the address keys, and logs a row without person', async () => {
    const admin = await makeAdmin();
    const target = await createPerson(db);
    const s = setup({ requestsPerIpPerHour: 1, verifyFailuresPerIpPerHour: 1 });
    const ip = '203.0.113.7';
    await s.request(target.email, ip);
    s.advance(3 * MIN);
    await expect(s.request(target.email, ip)).rejects.toBeInstanceOf(TooManyRequestsError);
    await verifyCode(s.deps, { address: target.email, code: '00000000', ip });
    expect(await verifyCode(s.deps, { address: target.email, code: '00000000', ip })).toMatchObject({ reason: VERIFY_FAILURE.RATE_LIMITED });
    // Address keys: the pause is over, but the hour key holds one hit and the mail key one.
    expect(s.deps.limiter.peek(`hour:${target.email}`, { max: 1, windowMs: 3_600_000 }).allowed).toBe(false);

    await releaseNetworks(s.deps, { actorId: admin.id });
    expect(s.deps.limiter.peek(`hour:${target.email}`, { max: 1, windowMs: 3_600_000 }).allowed).toBe(false);
    expect(s.deps.limiter.peek(`mail:${target.email}`, { max: 1, windowMs: 3_600_000 }).allowed).toBe(false);
    expect(await verifyCode(s.deps, { address: target.email, code: '00000000', ip })).toMatchObject({ reason: expect.not.stringMatching(VERIFY_FAILURE.RATE_LIMITED) });
    // The same IP can request again (the address limit is not involved: another address).
    const other = await createPerson(db);
    await expect(s.request(other.email, ip)).resolves.toEqual({ accepted: true });
    const rows = await rowsOf(admin.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.personId).toBeNull();
  });

  it('is forbidden for non-admins', async () => {
    const { owner } = await world();
    const s = setup();
    await expect(releaseNetworks(s.deps, { actorId: owner.id })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(releaseNetworks(s.deps, { actorId: randomUUID() })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowsOf(owner.id)).toHaveLength(0);
  });
});

describe('getLoginStatus', () => {
  it('is OK for a fresh person and within the pause after a single request', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    const input = { actorId: manager.id, eventId: ev.id, personId: target.id };
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.OK);
    await s.request(target.email);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.OK);
  });

  it('reports CODE_LOCKED, then OK after a release', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    const input = { actorId: manager.id, eventId: ev.id, personId: target.id };
    await s.lock(target.email);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.CODE_LOCKED);
    await releaseMemberLogin(s.deps, input);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.OK);
  });

  it('reports an expired locked code as OK', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    await s.lock(target.email);
    s.advance(IDENTITY_LIMITS.codeTtlMs + 1);
    expect(await getLoginStatus(s.deps, { actorId: manager.id, eventId: ev.id, personId: target.id })).toBe(LOGIN_STATUS.OK);
  });

  it('reports RATE_LIMITED after the hourly limit', async () => {
    const { ev, manager, target } = await world();
    const s = setup({ requestsPerAddressPerHour: 2 });
    const input = { actorId: manager.id, eventId: ev.id, personId: target.id };
    await s.request(target.email);
    s.advance(3 * MIN);
    await s.request(target.email);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.RATE_LIMITED);
    await releaseMemberLogin(s.deps, input);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.OK);
  });

  it('reports MAIL_CAPPED after 3 codes in an hour', async () => {
    const { ev, manager, target } = await world();
    const s = setup();
    const input = { actorId: manager.id, eventId: ev.id, personId: target.id };
    for (let i = 0; i < 3; i++) {
      await s.request(target.email);
      s.advance(3 * MIN);
    }
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.MAIL_CAPPED);
    await releaseMemberLogin(s.deps, input);
    expect(await getLoginStatus(s.deps, input)).toBe(LOGIN_STATUS.OK);
  });

  it('does not record anything and applies the release permission rule', async () => {
    const { ev, helper, target } = await world();
    const other = await world();
    const s = setup();
    await expect(getLoginStatus(s.deps, { actorId: helper.id, eventId: ev.id, personId: target.id })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getLoginStatus(s.deps, { actorId: other.manager.id, eventId: ev.id, personId: target.id })).rejects.toBeInstanceOf(ForbiddenError);
    expect(s.deps.limiter.size()).toBe(0);
  });
});
