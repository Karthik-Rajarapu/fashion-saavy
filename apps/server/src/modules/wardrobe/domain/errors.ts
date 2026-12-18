/** Domain failures. The HTTP layer maps them to the shared error envelope. */
export class NotFoundError extends Error {}
export class InvalidRequestError extends Error {}
export class ConflictError extends Error {}

/** Too many requests for now; the caller may try again after `retryAfterSeconds`. */
export class RateLimitedError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message);
  }
}

/** A feature that depends on an outside service can't answer right now. The message is safe to show. */
export class UnavailableError extends Error {}
