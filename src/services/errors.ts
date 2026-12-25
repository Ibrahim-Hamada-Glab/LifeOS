export class NotFoundError extends Error {
  constructor(entity: string) {
    super(`${entity} not found`);
    this.name = "NotFoundError";
  }
}

/** The input is well formed but breaks a business rule. */
export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInputError";
  }
}

export function found<T>(row: T | undefined, entity: string): T {
  if (row === undefined) throw new NotFoundError(entity);
  return row;
}

export class NotLoggedInError extends Error {
  constructor(message = "Log in to continue") {
    super(message);
    this.name = "NotLoggedInError";
  }
}

/** The guest's tab was closed, or the guest was away too long. */
export class GuestEndedError extends NotLoggedInError {
  constructor() {
    super("Your guest session has ended");
    this.name = "GuestEndedError";
  }
}

export class GuestNotAllowedError extends Error {
  constructor() {
    super("This is not available for guest users");
    this.name = "GuestNotAllowedError";
  }
}

export class GuestLimitError extends Error {
  constructor() {
    super("Too many guests right now. Try again later");
    this.name = "GuestLimitError";
  }
}
