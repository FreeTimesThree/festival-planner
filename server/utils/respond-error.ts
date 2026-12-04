import { send, setResponseHeader, setResponseStatus } from 'h3';
import type { H3Event } from 'h3';
import { toHttpError } from './http-errors';

/** Writes the mapped error as a JSON response and returns the sent body promise (ends the request). */
export function respondError(event: H3Event, err: unknown) {
  const { status, headers, body } = toHttpError(err);
  setResponseStatus(event, status);
  for (const [name, value] of Object.entries(headers)) {
    setResponseHeader(event, name, value);
  }
  setResponseHeader(event, 'content-type', 'application/json');
  return send(event, JSON.stringify(body));
}
