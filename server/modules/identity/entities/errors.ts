export class TooManyRequestsError extends Error {
  readonly code = 'too_many_requests'

  constructor(readonly retryAfterMs: number) {
    super(`Too many requests, retry in ${retryAfterMs} ms`)
    this.name = 'TooManyRequestsError'
  }
}

export class UnauthenticatedError extends Error {
  readonly code = 'unauthenticated'

  constructor() {
    super('Not signed in')
    this.name = 'UnauthenticatedError'
  }
}

export class ForbiddenError extends Error {
  readonly code = 'forbidden'

  constructor() {
    super('Forbidden')
    this.name = 'ForbiddenError'
  }
}

export class InvalidCodeError extends Error {
  readonly code = 'invalid_code'

  constructor() {
    super('Invalid or expired code')
    this.name = 'InvalidCodeError'
  }
}

export class PersonNotFoundError extends Error {
  readonly code = 'person_not_found'

  constructor() {
    super('Person not found')
    this.name = 'PersonNotFoundError'
  }
}
