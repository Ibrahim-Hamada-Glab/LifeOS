/**
 * Undoes a patch that failed to save. Only its own keys go back, and only where they still hold
 * the failed value, so a later change is kept.
 */
export function revertPatch<T extends object>(current: T, patch: Partial<T>, before: T): T {
  const next = { ...current };
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (current[key] === patch[key]) next[key] = before[key];
  }
  return next;
}
