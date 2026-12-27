/**
 * Runs things one after another, in the order they were asked for: the
 * person's clicks and keys in one tab. A click that is slow to land holds the
 * keys typed after it, so a password never ends up in the box before it.
 *
 * The one at the front can be let go of (its page put up a dialog, and will
 * not answer until the person does), and is let go of by itself after `limit`.
 * That time counts from when its turn comes, never from when it was asked for.
 */
export class InTurn {
  private last: Promise<unknown> = Promise.resolve();
  private free: (() => void) | null = null;

  constructor(private readonly limit = 10_000) {}

  add<T>(work: () => Promise<T>): Promise<T> {
    const before = this.last;
    const run = before.then(work);
    this.last = before.then(
      () =>
        new Promise<void>((done) => {
          const timer = setTimeout(done, this.limit);
          this.free = done;
          const over = (): void => (clearTimeout(timer), done());
          run.then(over, over);
        }),
    );
    return run;
  }

  /** The next one need not wait for the one at the front. */
  letGo(): void {
    this.free?.();
  }

  /** When everything asked for so far is done or let go of. */
  idle(): Promise<unknown> {
    return this.last;
  }
}
