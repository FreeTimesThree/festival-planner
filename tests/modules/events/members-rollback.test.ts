// Own file because vi.mock applies to the whole file: deleteMembership is wrapped so that one call can fail
// after the sign-ups were already removed.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assignment, assignmentLog, membership } from '../../../server/database/schema';
import { createTestDb } from '../../helpers/db';
import { createAssignment, createEvent, createMember, createShift, createStation } from '../../helpers/factories';
import * as outbound from '#modules/events/outbound/members';
import { removeMember } from '#modules/events';

vi.mock('#modules/events/outbound/members', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#modules/events/outbound/members')>();
  return { ...actual, deleteMembership: vi.fn(actual.deleteMembership) };
});

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

describe('removeMember transaction', () => {
  it('a failure after the sign-ups were removed leaves sign-ups, log and membership unchanged', async () => {
    const event = await createEvent(db);
    const station = await createStation(db, { eventId: event.id });
    const shift = await createShift(db, { eventId: event.id, stationId: station.id });
    const manager = await createMember(db, event, { isManager: true });
    const helper = await createMember(db, event);
    await createAssignment(db, { eventId: event.id, shiftId: shift.id, personId: helper.id });

    let signUpsSeenInside = -1;
    vi.mocked(outbound.deleteMembership).mockImplementationOnce(async (tx) => {
      signUpsSeenInside = (await tx.select().from(assignment).where(eq(assignment.personId, helper.id))).length;
      throw new Error('injected failure');
    });

    await expect(removeMember({ db }, { eventId: event.id, personId: helper.id, actorId: manager.id }))
      .rejects.toThrow('injected failure');

    expect(signUpsSeenInside).toBe(0);
    expect(await db.select().from(assignment).where(eq(assignment.personId, helper.id))).toHaveLength(1);
    expect(await db.select().from(assignmentLog).where(eq(assignmentLog.personId, helper.id))).toHaveLength(0);
    expect(await db.select().from(membership).where(and(eq(membership.eventId, event.id), eq(membership.personId, helper.id))))
      .toHaveLength(1);
  });
});
