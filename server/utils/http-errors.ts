import { ForbiddenError, InvalidCodeError, TooManyRequestsError, UnauthenticatedError } from '#modules/identity'
import { ValidationError } from '#shared/errors'

export interface HttpErrorResponse {
  status: number
  headers: Record<string, string>
  body: { code: string, [key: string]: unknown }
}

/** Single mapping from thrown errors to HTTP. Unknown errors give a bare 500 and only their class/code is logged. */
export function toHttpError(err: unknown): HttpErrorResponse {
  if (err instanceof ValidationError) return { status: 400, headers: {}, body: { code: 'validation_error', issues: err.issues } }
  if (err instanceof UnauthenticatedError) return { status: 401, headers: {}, body: { code: 'unauthenticated' } }
  if (err instanceof InvalidCodeError) return { status: 401, headers: {}, body: { code: 'invalid_code' } }
  if (err instanceof ForbiddenError) return { status: 403, headers: {}, body: { code: 'forbidden' } }
  if (err instanceof TooManyRequestsError) {
    return {
      status: 429,
      headers: { 'Retry-After': String(Math.max(1, Math.ceil(err.retryAfterMs / 1000))) },
      body: { code: 'too_many_requests', retryAfterMs: err.retryAfterMs },
    }
  }
  // No message text: it may contain personal data.
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined
  console.error('Unhandled error', { class: err instanceof Error ? err.constructor.name : typeof err, code })
  return { status: 500, headers: {}, body: { code: 'internal_error' } }
}
