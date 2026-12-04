import { ERROR_CODE } from '#shared/domain';

export class TooManyRequestsError extends Error {
  readonly code = ERROR_CODE.TOO_MANY_REQUESTS;

  constructor(readonly retryAfterMs: number) {
    super(`Too many requests, retry in ${retryAfterMs} ms`);
    this.name = 'TooManyRequestsError';
  }
}

export class UnauthenticatedError extends Error {
  readonly code = ERROR_CODE.UNAUTHENTICATED;

  constructor() {
    super('Not signed in');
    this.name = 'UnauthenticatedError';
  }
}

export class ForbiddenError extends Error {
  readonly code = ERROR_CODE.FORBIDDEN;

  constructor() {
    super('Forbidden');
    this.name = 'ForbiddenError';
  }
}

export class InvalidCodeError extends Error {
  readonly code = ERROR_CODE.INVALID_CODE;

  constructor() {
    super('Invalid or expired code');
    this.name = 'InvalidCodeError';
  }
}

export class PersonNotFoundError extends Error {
  readonly code = ERROR_CODE.PERSON_NOT_FOUND;

  constructor() {
    super('Person not found');
    this.name = 'PersonNotFoundError';
  }
}
