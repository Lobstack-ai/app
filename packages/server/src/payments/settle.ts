/**
 * Settling a payment whose fate was not known when it was sent.
 *
 * `sent` means "it may be out, and nobody has read its receipt": the wait for
 * the receipt ran out, or the network never said whether it took the
 * transaction. It counts against the day's limits, so it must not stay that
 * way for good. Looked at again here, it becomes verified, mismatch or failed
 * when the chain can say which, and stays `sent` when it cannot yet.
 *
 * `failed` is looked at again too, when it carries a hash. A receipt is the
 * only proof here: "no RPC has this transaction" can be wrong for a while
 * (RPCs trail the chain), so a payment called failed that later has a receipt
 * is put right, and counted again.
 *
 * An x402 payment is not asked about by hash. Its hash is only what the seller
 * said, and a seller that was handed the signed authorization can settle it
 * until it runs out, whatever it said. The token knows whether that
 * authorization was used, so that is what settles it.
 */
import { explorerTx, fromAtomic, type ChainPayment, type Id } from '@harness/core';
import type { Store } from '@harness/store';
import { authorizationFate, publicClient, readReceipt, seenOnChain, type ChainDeps } from './chain.js';
import type { PaymentService } from './service.js';
import { verifyPayment, type ActResult } from './transfer.js';

/**
 * How long after it was sent before "no receipt, no RPC has it, and the nonce
 * is used" is believed. Public RPCs sit behind load balancers and can trail
 * the chain by many blocks, so straight after a send all three can be true of
 * a transaction that went through. Three minutes is hundreds of Monad blocks:
 * long past ordinary lag, short enough that an allowance is not held all day.
 */
export const SETTLE_MIN_AGE_MS = 3 * 60_000;

/**
 * After this long, "no RPC has it" is not believed at all: nodes may no longer
 * answer for an old transaction, and nothing recent is waiting on the answer.
 * The payment stays `sent`, and the person is told it could not be confirmed.
 */
export const SETTLE_MAX_AGE_MS = 24 * 60 * 60_000;

/** Look again at one payment. Null when there is nothing new to say about it. */
export async function settleOne(payments: PaymentService, store: Store, p: ChainPayment, deps: ChainDeps = {}): Promise<ActResult | null> {
  if (p.kind === 'x402' && p.plan.authorization) return p.status === 'sent' ? settleAuthorization(payments, store, p, p.plan.authorization, deps) : null;
  if (!p.txHash || (p.status !== 'sent' && p.status !== 'failed')) return null;
  const net = payments.networkOf(p);
  const hash = p.txHash as `0x${string}`;
  const now = { ...deps, waitMs: 0 };
  const receipt = await readReceipt(net, hash, now);
  // Called failed, and the chain has it after all: put it right. (A reverted one is failed already.)
  if (p.status === 'failed') {
    // Unless the receipt is another payment's. A send that was refused keeps its hash, and a new plan
    // for the same amount and payee signs the very same transaction while the nonce has not moved.
    // When that one goes out, the receipt is its, not this one's. byTxHash gives the holder that is
    // not failed first, and otherwise the oldest, so one transaction never verifies two payments.
    if (!receipt.ok || store.payments.byTxHash(hash)?.id !== p.id) return null;
    return verifyPayment(payments, store, p.id, hash, now);
  }
  if (receipt.status !== 'missing') return verifyPayment(payments, store, p.id, hash, now);

  // No receipt. It can still never arrive: when the wallet has moved past this
  // transaction's nonce and no RPC has heard of this transaction, a different
  // one took its place. Believed only inside the window above.
  const age = Date.now() - Date.parse(p.updatedAt);
  if (age < SETTLE_MIN_AGE_MS) return null;
  if (age > SETTLE_MAX_AGE_MS) {
    return { payment: p, text: `This payment could not be confirmed: it was sent over a day ago and the network has no receipt for it. It stays marked sent. Look at it on the explorer: ${explorerTx(net, hash)}` };
  }
  const nonce = p.plan.nonce;
  if (typeof nonce !== 'number') return null;
  let used: number;
  try {
    // Read the nonce first, so a transaction mined in between is seen by the lookup below.
    used = await publicClient(net, deps).getTransactionCount({ address: p.from as `0x${string}`, blockTag: 'latest' });
  } catch {
    return null;
  }
  if (used <= nonce || (await seenOnChain(net, hash, deps)) !== 'nowhere') return null;
  const verification = `Not sent: another transaction took this one’s place in the wallet’s order (nonce ${nonce}), so it can never go through`;
  return { payment: store.payments.setStatus(p.id, 'failed', { verification }), text: `${verification}. No money moved.` };
}

/** An x402 payment the seller did not prove: paid when the authorization was used, not paid when it ran out unused. */
async function settleAuthorization(
  payments: PaymentService,
  store: Store,
  p: ChainPayment,
  auth: NonNullable<ChainPayment['plan']['authorization']>,
  deps: ChainDeps,
): Promise<ActResult | null> {
  const net = payments.networkOf(p);
  // The transaction the seller named may have been late, not made up. Its receipt says more than "used".
  if (p.txHash && (await readReceipt(net, p.txHash as `0x${string}`, deps)).ok) {
    return verifyPayment(payments, store, p.id, p.txHash as `0x${string}`, { ...deps, waitMs: 0 });
  }
  const fate = await authorizationFate(net, p.from as `0x${string}`, auth, deps);
  if (fate === 'open') return null;
  const amount = `${fromAtomic(BigInt(p.amount), net.usdc.decimals)} USDC`;
  const verification =
    fate === 'used'
      ? `Paid on ${net.name}: ${amount} from ${p.from} to ${p.payTo}, as planned. The seller gave no transaction that proves it; USDC itself shows the signed payment was used`
      : `Not paid: the signed payment of ${amount} ran out at ${new Date(auth.validBefore * 1000).toISOString()} without being used. No money moved`;
  const payment = store.payments.setStatus(p.id, fate === 'used' ? 'verified' : 'failed', { verification: `${verification}.` });
  return { payment, text: `${verification}.` };
}

/**
 * Look again at a bot's unsettled payments from today and yesterday (UTC), so
 * the day's count is what really went out. Costs nothing when there are none.
 *
 * `budgetMs` is the most the caller waits. The looking carries on after it and
 * records what it finds; the caller just does not wait for it.
 */
export async function settleSent(payments: PaymentService, store: Store, botId: Id, deps: ChainDeps = {}, budgetMs?: number): Promise<void> {
  const work = (async () => {
    try {
      const since = `${new Date(Date.now() - 24 * 60 * 60_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
      for (const p of store.payments.listSince(botId, since)) {
        // A failed one that reverted on chain has its receipt already; one with no hash never left.
        if (p.status === 'failed' && /reverted on chain/.test(p.verification ?? '')) continue;
        try {
          await settleOne(payments, store, p, deps);
        } catch {
          /* the chain could not be read: it stays as it is */
        }
      }
    } catch {
      /* nothing to settle that can be read */
    }
  })();
  if (budgetMs === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((done) => (timer = setTimeout(done, budgetMs)))]);
  clearTimeout(timer);
}
