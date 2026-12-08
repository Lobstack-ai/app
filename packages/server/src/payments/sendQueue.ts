/**
 * One send at a time per wallet.
 *
 * A transaction takes the wallet's next nonce. Two sends that prepare at the
 * same moment read the same nonce: for the same amount and payee they sign the
 * very same transaction (one transfer on chain, two payments that think they
 * made it), and for different ones the second is turned away as "nonce too
 * low". So a wallet's sends go in a line, each one through to its receipt (or
 * to giving up waiting for it) before the next reads the nonce.
 *
 * Kept here, per address, and not on PaymentService: the RPC layer makes a new
 * PaymentService for every call, so a line kept on it would have one person in it.
 */
const tails = new Map<string, Promise<void>>();

export function oneSendAtATime<T>(wallet: string, send: () => Promise<T>): Promise<T> {
  const run = (tails.get(wallet) ?? Promise.resolve()).then(send);
  const tail: Promise<void> = run.then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    if (tails.get(wallet) === tail) tails.delete(wallet);
  });
  tails.set(wallet, tail);
  return run;
}
