// Saves a list one change at a time, in the order the changes were made.
//
// If the server refuses one, the changes already waiting behind it were built on
// a list it never accepted, so they are dropped. `recover` puts the screen back
// in step with the server before anything new is sent.

export function createSaveQueue<T>(
  save: (value: T) => Promise<void>,
  recover: (error: unknown) => Promise<void>,
) {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;

  /** Resolves false when the change was dropped behind a refused save. */
  return (value: T): Promise<boolean> => {
    const mine = generation;
    const run = tail.then(async () => {
      if (mine !== generation) return false;
      try {
        await save(value);
        return true;
      } catch (error) {
        try {
          await recover(error);
        } finally {
          // Counted after recovery, so changes made while it ran are dropped too.
          generation++;
        }
        throw error;
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };
}
