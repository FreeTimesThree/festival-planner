import { getRouterParam } from 'h3';
import type { H3Event } from 'h3';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** A malformed id becomes the nil UUID, so the service answers "not found" like for any unknown id (and the database never sees bad syntax). */
export function toUuid(value: string | undefined): string {
  return value && UUID.test(value) ? value : NIL_UUID;
}

export function uuidParam(event: H3Event, name: string): string {
  return toUuid(getRouterParam(event, name));
}
