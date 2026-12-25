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
