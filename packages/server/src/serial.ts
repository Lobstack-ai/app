/**
 * One task at a time, in the order they were asked for.
 *
 * The vault's methods return promises (vault.ts), so a method that reads an
 * entry, decides, and writes it back now has `await`s in the middle, and a
 * second call could start between them. Where that would matter -- two saves
 * of the same new login becoming two rows, a relay's older state written
 * over its newer one -- the method runs through one of these, and the second
 * call starts when the first has finished, as it always did.
 *
 * A task that throws or rejects fails its own caller only; the next still runs.
 * Not re-entrant: a task that queues another on the same queue and waits for
 * it never finishes.
 */
export type SerialQueue = <T>(task: () => T | Promise<T>) => Promise<T>;

export function serialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => T | Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/** A value, or a promise of one: for a callback that may have to ask the vault, and in a test need not. */
export type MaybePromise<T> = T | Promise<T>;
