import { afterAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { loginCode, ownerAllowlist, person, platformAdmin, session } from '../../../server/database/schema';
import { MAIL_STATUS, type MailMessage, type Mailer } from '#modules/messaging';
import {
  addOwnerAllowlist, addPlatformAdmin, getProfile, isPlatformAdmin, listOwnerAllowlist, purgeExpired, removeOwnerAllowlist,
  requestCode, resolveEventAccess, setLocale, setName, settlePendingMail, IDENTITY_LIMITS, createRateLimiter,
  type IdentityDeps,
} from '#modules/identity';
import { ValidationError } from '#shared/errors';
import { createTestDb } from '../../helpers/db';
import { createEvent, createMember, createPerson } from '../../helpers/factories';
import { createRecordingSignals } from '../../helpers/signals';
import { noLoginMailCap } from '../../helpers/login-mails';

const db = createTestDb();
afterAll(() => db.$client.end());

const T0 = new Date('2026-06-01T12:00:00Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const addr = () => `${randomUUID()}@example.test`;

function setup() {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return { status: MAIL_STATUS.SENT };
    },
  };
  const deps: IdentityDeps = {
    db,
    clock: () => T0,
    mailer,
    limiter: createRateLimiter(() => T0),
    loginMails: noLoginMailCap,
    signals: createRecordingSignals(),
    secret: 'test-secret',
    limits: { ...IDENTITY_LIMITS },
    baseUrl: 'https://example.test',
    random: n => new Uint8Array(randomBytes(n)),
    sleep: async () => {},
  };
  return { deps, sent };
}

const insertAllowlist = (email: string) => db.insert(ownerAllowlist).values({ email });
const insertAdmin = (email: string) => db.insert(platformAdmin).values({ email });

describe('setName', () => {
  it('trims and returns the profile', async () => {
    const { deps } = setup();
    const p = await createPerson(db);
    const profile = await setName(deps, { personId: p.id, name: '  Anna Beispiel  ' });
    expect(profile).toMatchObject({ id: p.id, email: p.email, name: 'Anna Beispiel' });
    const [row] = await db.select().from(person).where(eq(person.id, p.id));
    expect(row!.name).toBe('Anna Beispiel');
  });

  it.each([['empty', ''], ['whitespace', '   '], ['101 chars', 'a'.repeat(101)]])('rejects %s', async (_l, name) => {
    const { deps } = setup();
    const p = await createPerson(db);
    await expect(setName(deps, { personId: p.id, name })).rejects.toBeInstanceOf(ValidationError);
  });

  it('accepts 100 characters', async () => {
    const { deps } = setup();
    const p = await createPerson(db);
    expect((await setName(deps, { personId: p.id, name: 'a'.repeat(100) })).name).toHaveLength(100);
  });

  it('throws person_not_found for an unknown person', async () => {
    const { deps } = setup();
    await expect(setName(deps, { personId: randomUUID(), name: 'X' })).rejects.toMatchObject({ code: 'person_not_found' });
  });
});

describe('getProfile', () => {
  it('reflects name, locale and admin flag', async () => {
    const { deps } = setup();
    const p = await createPerson(db);
    expect(await getProfile(deps, p.id)).toEqual({ id: p.id, email: p.email, name: null, locale: null, isPlatformAdmin: false });
    await setName(deps, { personId: p.id, name: 'Anna' });
    await setLocale(deps, { personId: p.id, locale: 'en' });
    await insertAdmin(p.email);
    expect(await getProfile(deps, p.id)).toEqual({ id: p.id, email: p.email, name: 'Anna', locale: 'en', isPlatformAdmin: true });
  });

  it('throws person_not_found for an unknown person', async () => {
    await expect(getProfile(setup().deps, randomUUID())).rejects.toMatchObject({ code: 'person_not_found' });
  });
});

describe('setLocale', () => {
  it('stores de and en and changes on a second call', async () => {
    const { deps } = setup();
    const p = await createPerson(db);
    expect((await setLocale(deps, { personId: p.id, locale: 'de' })).locale).toBe('de');
    expect((await setLocale(deps, { personId: p.id, locale: 'en' })).locale).toBe('en');
    const [row] = await db.select().from(person).where(eq(person.id, p.id));
    expect(row!.locale).toBe('en');
  });

  it.each(['fr', ''])('rejects %j', async (locale) => {
    const { deps } = setup();
    const p = await createPerson(db);
    await expect(setLocale(deps, { personId: p.id, locale })).rejects.toBeInstanceOf(ValidationError);
  });

  it('throws person_not_found for an unknown person', async () => {
    await expect(setLocale(setup().deps, { personId: randomUUID(), locale: 'de' })).rejects.toMatchObject({ code: 'person_not_found' });
  });
});

describe('owner allowlist', () => {
  it('add is idempotent and lower-cases', async () => {
    const { deps } = setup();
    const email = addr();
    expect(await addOwnerAllowlist(deps, { email: ` ${email.toUpperCase()} ` })).toBe(email);
    await addOwnerAllowlist(deps, { email });
    const rows = await db.select().from(ownerAllowlist).where(eq(ownerAllowlist.email, email));
    expect(rows).toHaveLength(1);
  });

  it('rejects an invalid address', async () => {
    await expect(addOwnerAllowlist(setup().deps, { email: 'nope' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('lists sorted entries', async () => {
    const { deps } = setup();
    const tag = randomUUID();
    const emails = [`b-${tag}@example.test`, `a-${tag}@example.test`, `c-${tag}@example.test`];
    for (const email of emails) {
      await addOwnerAllowlist(deps, { email });
    }
    const mine = (await listOwnerAllowlist(deps)).filter(e => e.includes(tag));
    expect(mine).toEqual([...emails].sort());
    const all = await listOwnerAllowlist(deps);
    expect(all).toEqual([...all].sort());
  });

  it('remove is idempotent and reports false for a missing entry', async () => {
    const { deps } = setup();
    const p = await createPerson(db);
    await insertAllowlist(p.email);
    expect(await removeOwnerAllowlist(deps, { email: p.email.toUpperCase() })).toBe(true);
    expect(await removeOwnerAllowlist(deps, { email: p.email })).toBe(false);
    expect(await removeOwnerAllowlist(deps, { email: addr() })).toBe(false);
    expect(await db.select().from(person).where(eq(person.id, p.id))).toHaveLength(1);
  });

  it('an added address gets a code, a removed one stops getting codes', async () => {
    const { deps, sent } = setup();
    const email = addr();
    await addOwnerAllowlist(deps, { email });
    await requestCode(deps, { address: email, ip: null });
    await settlePendingMail();
    expect(sent.filter(m => m.to === email)).toHaveLength(1);

    await removeOwnerAllowlist(deps, { email });
    const other = addr();
    await addOwnerAllowlist(deps, { email: other });
    await removeOwnerAllowlist(deps, { email: other });
    await requestCode(deps, { address: other, ip: null });
    await settlePendingMail();
    expect(sent.filter(m => m.to === other)).toHaveLength(0);
  });
});

describe('platform admin', () => {
  it('add and check are idempotent and case-insensitive', async () => {
    const { deps } = setup();
    const email = addr();
    expect(await isPlatformAdmin(deps, email)).toBe(false);
    await addPlatformAdmin(deps, { email: email.toUpperCase() });
    await addPlatformAdmin(deps, { email });
    expect(await isPlatformAdmin(deps, email)).toBe(true);
    expect(await isPlatformAdmin(deps, email.toUpperCase())).toBe(true);
    expect(await db.select().from(platformAdmin).where(eq(platformAdmin.email, email))).toHaveLength(1);
  });
});

describe('resolveEventAccess', () => {
  it('returns the flags, null for non-members and other events', async () => {
    const { deps } = setup();
    const ev = await createEvent(db);
    const other = await createEvent(db);
    const manager = await createMember(db, ev, { isManager: true });
    const owner = await createMember(db, ev, { isOwner: true });
    const plain = await createMember(db, ev);
    const stranger = await createPerson(db);
    const elsewhere = await createMember(db, other, { isManager: true });

    expect(await resolveEventAccess(deps, { personId: manager.id, eventId: ev.id })).toEqual({ isManager: true, isOwner: false });
    expect(await resolveEventAccess(deps, { personId: owner.id, eventId: ev.id })).toEqual({ isManager: false, isOwner: true });
    expect(await resolveEventAccess(deps, { personId: plain.id, eventId: ev.id })).toEqual({ isManager: false, isOwner: false });
    expect(await resolveEventAccess(deps, { personId: stranger.id, eventId: ev.id })).toBeNull();
    expect(await resolveEventAccess(deps, { personId: elsewhere.id, eventId: ev.id })).toBeNull();
  });
});

describe('purgeExpired', () => {
  it('removes old codes and idle sessions and keeps the rest', async () => {
    const { deps } = setup();
    const a = addr();
    const code = (expiresAt: Date, n: string) => ({ address: a, codeHash: n, expiresAt, createdAt: new Date(expiresAt.getTime() - 5 * 60_000) });
    const [old] = await db.insert(loginCode).values([
      code(new Date(T0.getTime() - DAY - 1000), 'old'),
      code(new Date(T0.getTime() - 23 * HOUR), 'recent'),
      code(new Date(T0.getTime() + 5 * 60_000), 'fresh'),
    ]).returning();
    const p = await createPerson(db);
    const [idle, active] = await db.insert(session).values([
      { personId: p.id, tokenHash: randomUUID(), createdAt: T0, lastActiveAt: new Date(T0.getTime() - 30 * DAY) },
      { personId: p.id, tokenHash: randomUUID(), createdAt: T0, lastActiveAt: new Date(T0.getTime() - 29 * DAY) },
    ]).returning();

    // other rows from parallel tests may be purged too, so check counts as lower bounds and rows exactly
    const counts = await purgeExpired(deps);
    expect(counts.codes).toBeGreaterThanOrEqual(1);
    expect(counts.sessions).toBeGreaterThanOrEqual(1);

    const left = (await db.select().from(loginCode).where(eq(loginCode.address, a))).map(r => r.codeHash).sort();
    expect(left).toEqual(['fresh', 'recent']);
    expect(old!.codeHash).toBe('old');
    const sessions = (await db.select().from(session).where(eq(session.personId, p.id))).map(r => r.id);
    expect(sessions).toEqual([active!.id]);
    expect(sessions).not.toContain(idle!.id);
    expect(await db.select().from(person).where(eq(person.id, p.id))).toHaveLength(1);
  });
});
