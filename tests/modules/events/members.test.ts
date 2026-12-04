import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { assignment, assignmentLog, membership, person } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { eventDeps } from '../../helpers/event-deps';
import { createAssignment, createEvent, createMember, createMembership, createShift, createStation } from '../../helpers/factories';
import { ASSIGNMENT_ACTION, EVENT_STATUS, MAX_MEMBERS_PER_REQUEST, MEMBER_ROLE } from '#shared/domain';
import { signUp } from '#modules/assignments';
import {
  addMembers,
  EventArchivedError,
  InvalidAddressError,
  listMembers,
  MemberIsManagerError,
  MemberNotFoundError,
  OwnerProtectedError,
  removeMember,
  setMemberRole,
  TooManyMembersError,
} from '#modules/events';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

const deps = () => eventDeps(db);
const utc = (hhmm: string) => new Date(`2026-07-10T${hhmm}:00Z`);

/** Unique addresses for one test: `tag-1@...`, `tag-2@...` */
function addresses(n: number): string[] {
  const tag = randomUUID().slice(0, 8);
  return Array.from({ length: n }, (_, i) => `m${i + 1}-${tag}@example.test`);
}

async function eventWithOwner(status: (typeof EVENT_STATUS)[keyof typeof EVENT_STATUS] = EVENT_STATUS.ONGOING) {
  const event = await createEvent(db, { status });
  await createMembership(db, { eventId: event.id, personId: event.ownerId, isManager: true, isOwner: true });
  const manager = await createMember(db, event, { isManager: true, name: null });
  return { event, owner: event.ownerId, manager };
}

async function memberRows(eventId: string) {
  return db.select().from(membership).where(eq(membership.eventId, eventId));
}

async function peopleByEmail(emails: string[]) {
  return db.select().from(person).where(inArray(person.email, emails));
}

describe('addMembers', () => {
  it('three new addresses as helpers: three person rows and three helper memberships', async () => {
    const { event } = await eventWithOwner();
    const list = addresses(3);

    const result = await addMembers(deps(), { eventId: event.id, addresses: list, role: MEMBER_ROLE.HELPER });

    expect(result.map(r => [r.address, r.result])).toEqual(list.map(a => [a, 'added']));
    const people = await peopleByEmail(list);
    expect(people).toHaveLength(3);
    expect(people.every(p => p.name === null)).toBe(true);
    const rows = await memberRows(event.id);
    for (const p of people) {
      expect(rows).toContainEqual({ eventId: event.id, personId: p.id, isManager: false, isOwner: false });
    }
    expect(await db.select().from(assignment).where(eq(assignment.eventId, event.id))).toHaveLength(0);
  });

  it('new addresses as managers get the manager flag', async () => {
    const { event } = await eventWithOwner();
    const [address] = addresses(1);
    const [entry] = await addMembers(deps(), { eventId: event.id, addresses: [address!], role: MEMBER_ROLE.MANAGER });
    expect(entry!.result).toBe('added');
    expect((await memberRows(event.id)).find(r => r.personId === entry!.personId)).toMatchObject({ isManager: true, isOwner: false });
  });

  it('helper added as manager is promoted; manager or owner added as helper and same role again are already members', async () => {
    const { event, owner, manager } = await eventWithOwner();
    const helper = await createMember(db, event);
    const otherHelper = await createMember(db, event);

    const asManager = await addMembers(deps(), { eventId: event.id, addresses: [helper.email, manager.email], role: MEMBER_ROLE.MANAGER });
    expect(asManager.map(r => r.result)).toEqual(['promoted', 'already_member']);

    const ownerRow = await db.select({ email: person.email }).from(person).where(eq(person.id, owner));
    const asHelper = await addMembers(deps(), {
      eventId: event.id,
      addresses: [manager.email, ownerRow[0]!.email, otherHelper.email],
      role: MEMBER_ROLE.HELPER,
    });
    expect(asHelper.map(r => r.result)).toEqual(['already_member', 'already_member', 'already_member']);

    const rows = await memberRows(event.id);
    expect(rows.find(r => r.personId === helper.id)).toMatchObject({ isManager: true, isOwner: false });
    expect(rows.find(r => r.personId === manager.id)).toMatchObject({ isManager: true, isOwner: false });
    expect(rows.find(r => r.personId === owner)).toMatchObject({ isManager: true, isOwner: true });
    expect(rows.find(r => r.personId === otherHelper.id)).toMatchObject({ isManager: false, isOwner: false });
  });

  it('mixed case, whitespace and duplicates are stored once in lower case', async () => {
    const { event } = await eventWithOwner();
    const [a, b] = addresses(2);
    const result = await addMembers(deps(), {
      eventId: event.id,
      addresses: [`  ${a!.toUpperCase()} `, a!, b!.replace('example', 'EXAMPLE'), b!, `\t${b!.replace('m', 'M')}`],
      role: MEMBER_ROLE.HELPER,
    });
    expect(result.map(r => r.address)).toEqual([a, b]);
    expect(await peopleByEmail([a!, b!])).toHaveLength(2);
    expect(await memberRows(event.id)).toHaveLength(2 + 2); // owner, manager, a, b
  });

  it('one invalid address refuses the whole call and writes nothing', async () => {
    const { event } = await eventWithOwner();
    const list = addresses(3);
    const error = await addMembers(deps(), { eventId: event.id, addresses: [list[0]!, 'not an address', list[1]!, list[2]!], role: MEMBER_ROLE.HELPER })
      .catch(e => e);
    expect(error).toBeInstanceOf(InvalidAddressError);
    expect(error).toMatchObject({ positions: [1] });
    expect(error.message).not.toContain('not an address');
    expect(await peopleByEmail(list)).toHaveLength(0);
    expect(await memberRows(event.id)).toHaveLength(2);
  });

  it(`${MAX_MEMBERS_PER_REQUEST} addresses are stored completely, one more is refused and nothing is written`, { timeout: 30_000 }, async () => {
    const { event } = await eventWithOwner();
    const list = addresses(MAX_MEMBERS_PER_REQUEST + 1);

    const error = await addMembers(deps(), { eventId: event.id, addresses: list, role: MEMBER_ROLE.HELPER }).catch(e => e);
    expect(error).toBeInstanceOf(TooManyMembersError);
    expect(error).toMatchObject({ count: MAX_MEMBERS_PER_REQUEST + 1, max: MAX_MEMBERS_PER_REQUEST });
    expect(await peopleByEmail(list)).toHaveLength(0);
    expect(await memberRows(event.id)).toHaveLength(2);

    const accepted = list.slice(0, MAX_MEMBERS_PER_REQUEST);
    // duplicates in other case beyond the limit of raw lines do not count
    const raw = [...accepted, ...accepted.slice(0, 300).map(a => a.toUpperCase())];
    const result = await addMembers(deps(), { eventId: event.id, addresses: raw, role: MEMBER_ROLE.HELPER });
    expect(result).toHaveLength(MAX_MEMBERS_PER_REQUEST);
    expect(result.every(r => r.result === 'added')).toBe(true);
    expect(await peopleByEmail(accepted)).toHaveLength(MAX_MEMBERS_PER_REQUEST);
    expect(await memberRows(event.id)).toHaveLength(MAX_MEMBERS_PER_REQUEST + 2);
  });
});

describe('setMemberRole', () => {
  it('promotes a helper, withdraws a manager (also their own role) to helper', async () => {
    const { event, manager } = await eventWithOwner();
    const helper = await createMember(db, event);

    expect(await setMemberRole(deps(), { eventId: event.id, personId: helper.id, role: MEMBER_ROLE.MANAGER }))
      .toEqual({ isManager: true, isOwner: false });
    expect(await setMemberRole(deps(), { eventId: event.id, personId: manager.id, role: MEMBER_ROLE.HELPER }))
      .toEqual({ isManager: false, isOwner: false });

    const rows = await memberRows(event.id);
    expect(rows.find(r => r.personId === helper.id)).toMatchObject({ isManager: true });
    expect(rows.find(r => r.personId === manager.id)).toMatchObject({ isManager: false, isOwner: false });
  });

  it('the owner cannot be demoted', async () => {
    const { event, owner } = await eventWithOwner();
    await expect(setMemberRole(deps(), { eventId: event.id, personId: owner, role: MEMBER_ROLE.HELPER }))
      .rejects.toBeInstanceOf(OwnerProtectedError);
    expect((await memberRows(event.id)).find(r => r.personId === owner)).toMatchObject({ isManager: true, isOwner: true });
  });
});

describe('removeMember', () => {
  it('the owner cannot be removed, a manager must first be set back to helper', async () => {
    const { event, owner, manager } = await eventWithOwner();
    await expect(removeMember(deps(), { eventId: event.id, personId: owner, actorId: manager.id }))
      .rejects.toBeInstanceOf(OwnerProtectedError);
    await expect(removeMember(deps(), { eventId: event.id, personId: manager.id, actorId: manager.id }))
      .rejects.toBeInstanceOf(MemberIsManagerError);
    expect(await memberRows(event.id)).toHaveLength(2);

    await setMemberRole(deps(), { eventId: event.id, personId: manager.id, role: MEMBER_ROLE.HELPER });
    await removeMember(deps(), { eventId: event.id, personId: manager.id, actorId: owner });
    expect((await memberRows(event.id)).map(r => r.personId)).toEqual([owner]);
  });

  it('removing a helper with sign-ups deletes them, frees the capacity, logs each with the manager as author', async () => {
    const { event, manager } = await eventWithOwner();
    const station = await createStation(db, { eventId: event.id });
    const full = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('12:00'), capacity: 1 });
    const later = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('12:00'), endsAt: utc('14:00') });
    const helper = await createMember(db, event);
    const waiting = await createMember(db, event);
    await createAssignment(db, { eventId: event.id, shiftId: full.id, personId: helper.id });
    await createAssignment(db, { eventId: event.id, shiftId: later.id, personId: helper.id });

    expect(await removeMember(deps(), { eventId: event.id, personId: helper.id, actorId: manager.id }))
      .toEqual({ removedAssignments: 2 });

    expect(await db.select().from(assignment).where(eq(assignment.personId, helper.id))).toHaveLength(0);
    const log = await db.select().from(assignmentLog).where(and(eq(assignmentLog.eventId, event.id), eq(assignmentLog.personId, helper.id)));
    expect(log).toHaveLength(2);
    for (const entry of log) {
      expect(entry).toMatchObject({ action: ASSIGNMENT_ACTION.REMOVED_BY_MANAGER, authorId: manager.id, stationId: null, previousStationId: station.id });
    }
    expect(log.map(l => l.shiftId).sort()).toEqual([full.id, later.id].sort());
    expect((await memberRows(event.id)).some(r => r.personId === helper.id)).toBe(false);
    expect(await db.select().from(person).where(eq(person.id, helper.id))).toHaveLength(1);

    // the freed place can be taken
    await signUp({ db, clock: () => new Date('2026-07-01T08:00:00Z') }, { eventId: event.id, shiftId: full.id, personId: waiting.id });
  });

  it('without sign-ups the membership ends and the person row stays', async () => {
    const { event, manager } = await eventWithOwner();
    const helper = await createMember(db, event);
    expect(await removeMember(deps(), { eventId: event.id, personId: helper.id, actorId: manager.id }))
      .toEqual({ removedAssignments: 0 });
    expect((await memberRows(event.id)).some(r => r.personId === helper.id)).toBe(false);
    expect(await db.select().from(person).where(eq(person.id, helper.id))).toHaveLength(1);
  });
});

describe('unknown, foreign and malformed person ids', () => {
  it('are refused with MemberNotFoundError for role change and removal', async () => {
    const { event, manager } = await eventWithOwner();
    const other = await createEvent(db);
    const foreign = await createMember(db, other);
    for (const personId of [randomUUID(), foreign.id, 'not-a-uuid']) {
      await expect(setMemberRole(deps(), { eventId: event.id, personId, role: MEMBER_ROLE.MANAGER }))
        .rejects.toBeInstanceOf(MemberNotFoundError);
      await expect(removeMember(deps(), { eventId: event.id, personId, actorId: manager.id }))
        .rejects.toBeInstanceOf(MemberNotFoundError);
    }
    expect(await memberRows(other.id)).toEqual([{ eventId: other.id, personId: foreign.id, isManager: false, isOwner: false }]);
  });
});

describe('archived event', () => {
  it('refuses add, role change and remove and writes nothing', async () => {
    const { event, manager } = await eventWithOwner(EVENT_STATUS.ARCHIVED);
    const helper = await createMember(db, event);
    const [address] = addresses(1);

    await expect(addMembers(deps(), { eventId: event.id, addresses: [address!], role: MEMBER_ROLE.HELPER }))
      .rejects.toBeInstanceOf(EventArchivedError);
    await expect(setMemberRole(deps(), { eventId: event.id, personId: helper.id, role: MEMBER_ROLE.MANAGER }))
      .rejects.toBeInstanceOf(EventArchivedError);
    await expect(removeMember(deps(), { eventId: event.id, personId: helper.id, actorId: manager.id }))
      .rejects.toBeInstanceOf(EventArchivedError);

    expect(await peopleByEmail([address!])).toHaveLength(0);
    expect((await memberRows(event.id)).find(r => r.personId === helper.id)).toMatchObject({ isManager: false });
  });
});

describe('listMembers', () => {
  it('lists only members of that event with flags, address, name and sign-up count', async () => {
    const { event, owner, manager } = await eventWithOwner();
    const other = await createEvent(db);
    const stranger = await createMember(db, other);
    const helper = await createMember(db, event, {});
    await db.update(person).set({ name: 'Named Helper' }).where(eq(person.id, helper.id));
    const station = await createStation(db, { eventId: event.id });
    const a = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('10:00'), endsAt: utc('11:00') });
    const b = await createShift(db, { eventId: event.id, stationId: station.id, startsAt: utc('11:00'), endsAt: utc('12:00') });
    await createAssignment(db, { eventId: event.id, shiftId: a.id, personId: helper.id });
    await createAssignment(db, { eventId: event.id, shiftId: b.id, personId: helper.id });
    await createAssignment(db, { eventId: event.id, shiftId: a.id, personId: manager.id });
    // a sign-up in another event does not count
    const otherStation = await createStation(db, { eventId: other.id });
    const otherShift = await createShift(db, { eventId: other.id, stationId: otherStation.id });
    await createMembership(db, { eventId: other.id, personId: helper.id });
    await createAssignment(db, { eventId: other.id, shiftId: otherShift.id, personId: helper.id });

    const list = await listMembers(deps(), event.id);

    expect(list.map(m => m.personId)).toEqual([owner, manager.id, helper.id]);
    expect(list.some(m => m.personId === stranger.id || m.address === stranger.email)).toBe(false);
    expect(list.find(m => m.personId === helper.id)).toEqual({
      personId: helper.id,
      name: 'Named Helper',
      address: helper.email,
      isManager: false,
      isOwner: false,
      assignmentCount: 2,
      invitationState: null,
    });
    expect(list.find(m => m.personId === manager.id)).toMatchObject({ isManager: true, isOwner: false, assignmentCount: 1, name: null });
    expect(list.find(m => m.personId === owner)).toMatchObject({ isManager: true, isOwner: true, assignmentCount: 0 });
  });
});
