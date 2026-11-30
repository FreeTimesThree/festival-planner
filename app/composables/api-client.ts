import type { ObjectValues } from '#shared/types'

export const HTTP_METHOD = { GET: 'GET', POST: 'POST', PUT: 'PUT', PATCH: 'PATCH', DELETE: 'DELETE' } as const
export type HttpMethod = ObjectValues<typeof HTTP_METHOD>

/** Error body of the API: the stable `code` plus route-specific fields (e.g. `issues`, `conflictCount`). */
export interface ApiErrorBody {
  code: string
  [key: string]: unknown
}

/** A failed API call. Screens map `code` to a message with `errorMessageKey`; the message is only the code. */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly body: ApiErrorBody

  constructor(status: number, body: ApiErrorBody) {
    super(body.code)
    this.name = 'ApiError'
    this.status = status
    this.code = body.code
    this.body = body
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === 'object' && value !== null && typeof (value as { code?: unknown }).code === 'string'
}

/** ofetch errors carry the parsed body (`data`) and the HTTP status; anything else is a failed request. */
function toApiError(err: unknown): ApiError {
  const { data, status } = (err ?? {}) as { data?: unknown, status?: unknown }
  if (isErrorBody(data)) {
    return new ApiError(typeof status === 'number' ? status : 0, data)
  }
  return new ApiError(0, { code: 'request_failed' })
}

/** `$fetch` with the typed route map erased: the helper is generic over the response, not over the route. */
type RequestFn = <T>(path: string, options: { method: HttpMethod, body?: unknown }) => Promise<T>

export interface ApiClient {
  get: <T>(path: string) => Promise<T>
  post: <T>(path: string, body?: unknown) => Promise<T>
  put: <T>(path: string, body?: unknown) => Promise<T>
  patch: <T>(path: string, body?: unknown) => Promise<T>
  remove: (path: string) => Promise<void>
}

/**
 * Request helper for the domain composables. It uses `useRequestFetch`: in the browser that is a plain `$fetch`
 * (same origin, so the browser sends `Origin` on writing calls, which the origin check accepts); during server
 * rendering it forwards the incoming request headers, so the session cookie reaches the API route, and the
 * forwarded `Origin` or `Sec-Fetch-Site` of the page request satisfies the origin check.
 */
export function useApiClient(): ApiClient {
  const fetcher = useRequestFetch() as unknown as RequestFn

  async function call<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    try {
      return await fetcher<T>(path, { method, body })
    }
    catch (err) {
      throw toApiError(err)
    }
  }

  return {
    get: path => call(HTTP_METHOD.GET, path),
    post: (path, body) => call(HTTP_METHOD.POST, path, body),
    put: (path, body) => call(HTTP_METHOD.PUT, path, body),
    patch: (path, body) => call(HTTP_METHOD.PATCH, path, body),
    remove: async (path) => {
      await call(HTTP_METHOD.DELETE, path)
    },
  }
}
