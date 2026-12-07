import type { SecretVault } from '../vault.js';

/**
 * A vault that answers late, the way one behind a broker in another process
 * will: every call waits for a turn of the event loop before it is applied,
 * and calls are applied in the order they were made (the contract in
 * vault.ts). The in-process vaults answer within the same tick, which hides
 * what a caller does wrong between its `await`s; this one shows it.
 *
 * `log` is every call in the order it was applied. `failNext` makes the next
 * `put` fail, once.
 */
export interface SlowVault extends SecretVault {
  readonly log: string[];
  failNext(message?: string): void;
  /** Resolves once every call made so far has been applied. */
  settled(): Promise<void>;
}

export function slowVault(inner: SecretVault): SlowVault {
  const log: string[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  let fail: string | null = null;
  const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const queued = <T>(name: string, apply: () => Promise<T>): Promise<T> => {
    const run = tail.then(turn).then(() => {
      log.push(name);
      return apply();
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return {
    log,
    failNext: (message = 'the vault could not be written') => {
      fail = message;
    },
    settled: () => tail.then(() => undefined),
    put: (ref, secrets, opts) =>
      queued(`put ${ref}`, async () => {
        if (fail !== null) {
          const message = fail;
          fail = null;
          throw new Error(message);
        }
        await inner.put(ref, secrets, opts);
      }),
    get: (ref, opts) => queued(`get ${ref}`, () => inner.get(ref, opts)),
    remove: (ref) => queued(`remove ${ref}`, () => inner.remove(ref)),
    has: (ref) => queued(`has ${ref}`, () => inner.has(ref)),
  };
}
