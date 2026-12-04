import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEvent } from '../helpers/factories';
import { createTestDb } from '../helpers/db';
import { EVENT_STATUS } from '#shared/domain';
import {
  assertEventWritable,
  EventArchivedError,
  EventNotFoundError,
  getEvent,
} from '#modules/events';

let db: ReturnType<typeof createTestDb>;

beforeAll(() => {
  db = createTestDb();
});
afterAll(() => db.$client.end());

describe('getEvent', () => {
  it('returns the event row created by the factory', async () => {
    const created = await createEvent(db, { name: 'Bike festival' });
    expect(await getEvent(db, created.id)).toEqual(created);
  });

  it('throws EventNotFoundError for an unknown id', async () => {
    const unknown = randomUUID();
    const error = await getEvent(db, unknown).catch(e => e);
    expect(error).toBeInstanceOf(EventNotFoundError);
    expect(error).toMatchObject({ code: 'event_not_found', eventId: unknown });
  });
});

describe('assertEventWritable', () => {
  it('passes for concept and ongoing events', async () => {
    const concept = await createEvent(db, { status: EVENT_STATUS.CONCEPT });
    const ongoing = await createEvent(db, { status: EVENT_STATUS.ONGOING });
    expect(() => assertEventWritable(concept)).not.toThrow();
    expect(() => assertEventWritable(ongoing)).not.toThrow();
  });

  it('throws EventArchivedError for an archived event', async () => {
    const archived = await createEvent(db, { status: EVENT_STATUS.ARCHIVED });
    expect(() => assertEventWritable(archived)).toThrow(EventArchivedError);
    try {
      assertEventWritable(archived);
    }
    catch (error) {
      expect(error).toMatchObject({ code: 'event_archived', eventId: archived.id });
    }
  });
});
