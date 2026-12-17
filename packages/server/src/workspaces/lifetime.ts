import { log } from '../logger.js';

/**
 * The side work one workspace has going on, so closing it can wait for it.
 *
 * A workspace does things nobody awaits: an agent looks back over a job after
 * it ends (review.ts), taste is learnt from feedback (taste.ts). Each is a
 * promise started with `void`, and each ends by writing to the workspace's
 * database. Deleting the workspace used to close that database underneath
 * them, so the next write threw "The database connection is not open" from a
 * timer nobody was holding.
 *
 * Closing is now an order, not an event:
 *
 *   1. `close()` -- nothing new starts, and `signal` tells work already in
 *      flight (a light-model call, lightModel.ts) to give up now rather than
 *      at its timeout;
 *   2. `drain()` -- wait for what is still running to finish;
 *   3. only then does the manager close the database.
 *
 * Work that fails after `close()` is not reported: the workspace it was for
 * is being deleted, and a warning about a write to it is noise.
 */
export class WorkspaceLifetime {
  readonly #controller = new AbortController();
  readonly #work = new Set<Promise<void>>();

  /** Aborted when the workspace starts closing. */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  get closed(): boolean {
    return this.#controller.signal.aborted;
  }

  /** How many pieces of side work are running now. */
  get pending(): number {
    return this.#work.size;
  }

  /**
   * Start a piece of side work, unless the workspace is closing.
   *
   * `fn` runs synchronously up to its first await, as a bare call would, so a
   * caller that relied on that ordering keeps it.
   */
  run(label: string, fn: () => Promise<unknown>): void {
    if (this.closed) return;
    const work: Promise<void> = (async () => {
      try {
        await fn();
      } catch (err) {
        if (!this.closed) log().warn(label, 'side work failed', { err });
      }
    })().finally(() => this.#work.delete(work));
    this.#work.add(work);
  }

  close(): void {
    this.#controller.abort();
  }

  /**
   * Wait for the side work still running, for at most `timeoutMs`.
   *
   * Resolves to how many are still running when it gives up. That is never
   * expected -- every piece is told to stop by `signal` -- and is logged, so
   * a hang shows up as a line rather than a delete that never finishes.
   */
  async drain(timeoutMs = 10_000): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    while (this.#work.size > 0) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...this.#work]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, left);
        }),
      ]);
      clearTimeout(timer);
    }
    return this.#work.size;
  }
}
