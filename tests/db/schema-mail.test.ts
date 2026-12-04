import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool } from '../helpers/db';

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(5);
});
afterAll(() => pool.end());

const T0 = '2026-06-01T08:00:00Z';
const T1 = '2026-06-01T10:00:00Z';

async function id(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(sql, params);
  return rows[0]!.id;
}
const newPerson = () => id('INSERT INTO person (email) VALUES ($1) RETURNING id', [`${randomUUID()}@example.test`]);
const newEvent = async () =>
  id('INSERT INTO event (owner_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4) RETURNING id', [await newPerson(), randomUUID(), T0, T1]);
const newOutbox = (eventId: string | null, personId: string | null) =>
  id(
    'INSERT INTO mail_outbox (kind, to_address, subject, text, priority, event_id, person_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    ['invitation', `${randomUUID()}@example.test`, 'subject', 'body', 'deferrable', eventId, personId],
  );
const invite = (eventId: string, personId: string, outboxId: string | null) =>
  pool.query(
    'INSERT INTO event_invitation (event_id, person_id, state, outbox_id) VALUES ($1, $2, $3, $4)',
    [eventId, personId, 'queued', outboxId],
  );
const count = async (table: string, col: string, value: string) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [value])).rows[0]!.n;

describe('event_invitation', () => {
  it('rejects a second invitation for the same event and person', async () => {
    const e = await newEvent();
    const p = await newPerson();
    await invite(e, p, null);
    await expect(invite(e, p, null)).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects an unknown state', async () => {
    const e = await newEvent();
    await expect(pool.query(
      'INSERT INTO event_invitation (event_id, person_id, state) VALUES ($1, $2, $3)',
      [e, await newPerson(), 'waiting'],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('is deleted with its event, and the event delete also removes the outbox rows of that event', async () => {
    const e = await newEvent();
    const p = await newPerson();
    const outboxId = await newOutbox(e, p);
    await invite(e, p, outboxId);
    await pool.query('DELETE FROM event WHERE id = $1', [e]);
    expect(await count('event_invitation', 'event_id', e)).toBe(0);
    expect(await count('mail_outbox', 'event_id', e)).toBe(0);
  });

  it('keeps the invitation when its outbox row is deleted and sets outbox_id to null', async () => {
    const e = await newEvent();
    const p = await newPerson();
    const outboxId = await newOutbox(e, p);
    await invite(e, p, outboxId);
    await pool.query('DELETE FROM mail_outbox WHERE id = $1', [outboxId]);
    const { rows } = await pool.query<{ state: string, outbox_id: string | null }>(
      'SELECT state, outbox_id FROM event_invitation WHERE event_id = $1 AND person_id = $2', [e, p]);
    expect(rows).toEqual([{ state: 'queued', outbox_id: null }]);
  });
});

describe('mail_outbox', () => {
  it('sets the defaults for status, attempts and timestamps', async () => {
    const id = await newOutbox(null, null);
    const { rows } = await pool.query(
      'SELECT status, attempts, next_attempt_at IS NOT NULL AS has_next, created_at IS NOT NULL AS has_created, claimed_at, sent_at FROM mail_outbox WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ status: 'queued', attempts: 0, has_next: true, has_created: true, claimed_at: null, sent_at: null });
  });

  it('rejects an unknown status', async () => {
    await expect(pool.query(
      'INSERT INTO mail_outbox (kind, to_address, subject, text, priority, status) VALUES ($1, $2, $3, $4, $5, $6)',
      ['x', 'a@example.test', 's', 't', 'immediate', 'paused'],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects negative attempts', async () => {
    await expect(pool.query(
      'INSERT INTO mail_outbox (kind, to_address, subject, text, priority, attempts) VALUES ($1, $2, $3, $4, $5, $6)',
      ['x', 'a@example.test', 's', 't', 'immediate', -1],
    )).rejects.toMatchObject({ code: '23514' });
  });
});

describe('mail_send', () => {
  it('rejects an unknown outcome and stores no address or text', async () => {
    await expect(pool.query(
      'INSERT INTO mail_send (provider, priority, outcome) VALUES ($1, $2, $3)',
      ['uberspace', 'immediate', 'pending'],
    )).rejects.toMatchObject({ code: '23514' });
    const { rows } = await pool.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1', ['mail_send']);
    expect(rows.map(r => r.column_name)).toEqual(['id', 'provider', 'priority', 'attempted_at', 'outcome']);
  });
});
