/**
 * Undoes a patch that failed to save. Only its own keys go back, and only where they still hold
 * the failed value, so a later change is kept.
 */
export function revertPatch<T extends object>(current: T, patch: Partial<T>, saved: T): T {
  const next = { ...current };
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (current[key] === patch[key]) next[key] = saved[key];
  }
  return next;
}

/**
 * Sends patches one at a time, in order, and remembers what was really saved. When a patch
 * fails, onFail receives a function that puts the current value back to the last saved one.
 */
export function createSaveQueue<T extends object>(initial: T, send: (patch: Partial<T>) => Promise<unknown>) {
  let saved = initial;
  let queue: Promise<void> = Promise.resolve();

  return (patch: Partial<T>, onFail: (undo: (current: T) => T) => void): Promise<void> => {
    queue = queue
      .then(() => send(patch))
      .then(
        () => {
          saved = { ...saved, ...patch };
        },
        () => {
          const lastSaved = saved;
          onFail((current) => revertPatch(current, patch, lastSaved));
        },
      );
    return queue;
  };
}
