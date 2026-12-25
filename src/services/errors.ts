import type { ErrorCode } from "@/i18n/error-text";

export type ErrorParams = Record<string, string | number>;

export class NotFoundError extends Error {
  readonly code: ErrorCode = "notFound";
  readonly params?: ErrorParams;

  constructor(entity: string) {
    super(`${entity} not found`);
    this.name = "NotFoundError";
  }
}

/** The input is well formed but breaks a business rule. */
export class InvalidInputError extends Error {
  constructor(
    message: string,
    readonly code?: ErrorCode,
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "InvalidInputError";
  }
}

export function found<T>(row: T | undefined, entity: string): T {
  if (row === undefined) throw new NotFoundError(entity);
  return row;
}

export class NotLoggedInError extends Error {
  readonly code: ErrorCode = "notLoggedIn";
  readonly params?: ErrorParams;

  constructor(message = "Log in to continue") {
    super(message);
    this.name = "NotLoggedInError";
  }
}

/** The guest's tab was closed, or the guest was away too long. */
export class GuestEndedError extends NotLoggedInError {
  override readonly code: ErrorCode = "guestEnded";

  constructor() {
    super("Your guest session has ended");
    this.name = "GuestEndedError";
  }
}

export class GuestNotAllowedError extends Error {
  readonly code: ErrorCode = "guestNotAllowed";
  readonly params?: ErrorParams;

  constructor() {
    super("This is not available for guest users");
    this.name = "GuestNotAllowedError";
  }
}

export class GuestLimitError extends Error {
  readonly code: ErrorCode = "guestLimit";
  readonly params?: ErrorParams;

  constructor() {
    super("Too many guests right now. Try again later");
    this.name = "GuestLimitError";
  }
}
