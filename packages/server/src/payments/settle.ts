/**
 * Settling a payment left as `sent`.
 *
 * `sent` means "it may be out, and nobody has read its receipt": the wait for
 * the receipt ran out, or the network never said whether it took the
 * transaction. It counts against the day's limits, so it must not stay that
 * way for good. Looked at again here, it becomes verified, mismatch or failed
 * when the chain can say which, and stays `sent` when it cannot yet.
 */
import type { ChainPayment, Id } from '@harness/core';
import type { Store } from '@harness/store';
import { publicClient, readReceipt, seenOnChain, type ChainDeps } from './chain.js';
import type { PaymentService } from './service.js';
import { verifyPayment, type ActResult } from './transfer.js';

/** Look again at one `sent` payment. Null when there is nothing new to say about it. */
export async function settleOne(payments: PaymentService, store: Store, p: ChainPayment, deps: ChainDeps = {}): Promise<ActResult | null> {
  if (p.status !== 'sent' || !p.txHash) return null;
  const net = payments.network;
  const hash = p.txHash as `0x${string}`;
  const now = { ...deps, waitMs: 0 };
  if ((await readReceipt(net, hash, now)).status !== 'missing') return verifyPayment(payments, store, p.id, hash, now);

  // No receipt. It can still never arrive: when the wallet has moved past this
  // transaction's nonce and no RPC has heard of this transaction, a different
  // one took its place. Read the nonce first, so one mined in between is seen below.
  const nonce = p.plan.nonce;
  if (typeof nonce !== 'number') return null;
  let used: number;
  try {
    used = await publicClient(net, deps).getTransactionCount({ address: p.from as `0x${string}`, blockTag: 'latest' });
  } catch {
    return null;
  }
  if (used <= nonce || (await seenOnChain(net, hash, deps)) !== 'nowhere') return null;
  const verification = `Not sent: another transaction took this one’s place in the wallet’s order (nonce ${nonce}), so it can never go through`;
  return { payment: store.payments.setStatus(p.id, 'failed', { verification }), text: `${verification}. No money moved.` };
}

/** Look again at today's `sent` payments for a bot, so the day's count is what really went out. Costs nothing when there are none. */
export async function settleSent(payments: PaymentService, store: Store, botId: Id, deps: ChainDeps = {}): Promise<void> {
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  for (const p of store.payments.listSince(botId, dayStart)) {
    try {
      await settleOne(payments, store, p, deps);
    } catch {
      /* the chain could not be read: it stays `sent`, and counted */
    }
  }
}
