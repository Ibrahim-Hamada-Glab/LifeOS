/**
 * Names the constraint a failed write broke. The local file and Turso report it in different
 * fields, but both keep SQLite's own message. Only the innermost error is read, because Drizzle's
 * wrapper repeats the user's own text.
 */
export function brokenConstraint(error: unknown): "foreign key" | "unique" | "other" | null {
  if (!(error instanceof Error)) return null;
  if (error.cause instanceof Error) return brokenConstraint(error.cause);
  if (/FOREIGN KEY constraint failed/i.test(error.message)) return "foreign key";
  if (/UNIQUE constraint failed/i.test(error.message)) return "unique";
  if (/constraint failed/i.test(error.message)) return "other";
  return null;
}

/** True when a write left out a required column, named as "table.column". */
export function isMissingValue(error: unknown, column: string): boolean {
  if (!(error instanceof Error)) return false;
  if (error.cause instanceof Error) return isMissingValue(error.cause, column);
  return error.message.includes(`NOT NULL constraint failed: ${column}`);
}
