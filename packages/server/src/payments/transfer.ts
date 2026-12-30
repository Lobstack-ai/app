/**
 * Plan → Act → Verify for a USDC transfer from a bot's wallet.
 *
 * plan:   simulate the transfer (eth_simulateV1), estimate gas (Monad charges
 *         the LIMIT, so it is set from the estimate, not a wallet default),
 *         check gas money, judge it against the rules, record it as planned.
 * act:    only a planned, unexpired payment; one at a time per wallet; signed
 *         here; then claimed (re-judged and marked sent in one step,
 *         PaymentService.claim) and only then broadcast, so two sends at once
 *         cannot both pass the rules or sign the same transaction.
 * verify: read the receipt and check the Transfer log matches the plan.
 */
import { BaseError, createWalletClient, keccak256, RpcRequestError, type Hex } from 'viem';
import { ALREADY_KNOWN_RE, seenOnChain, watchBroadcasts } from './chain.js';
import { oneSendAtATime } from './sendQueue.js';
import {
  explorerTx,
  fromAtomic,
  normalisePayee,
  toAtomic,
  usdcToUsd,
  type ChainPayment,
  type Id,
  type PaymentNetwork,
  type PaymentPlanDetail,
} from '@harness/core';
import type { Store } from '@harness/store';
import { balancesOf, chainFor, publicClient, readReceipt, sawTransfer, simulateCalls, transfersFromLogs, transportFor, usdcTransferData, type ChainDeps } from './chain.js';
import { WALLET_KEY_MISMATCH, type PaymentService } from './service.js';

/** Margin on the gas estimate. Small, because on Monad the whole limit is paid. */
const GAS_MARGIN = 115n; // percent

export interface TransferRequest {
  botId: Id;
  runId: Id | null;
  to: string;
  amountUsdc: string;
  /** Which network to pay on, by its id. Absent: the wallet's own. */
  network?: string;
  /** What the agent says it is for. */
  why?: string;
  unattended: boolean;
}

export async function planTransfer(payments: PaymentService, store: Store, req: TransferRequest, deps: ChainDeps = {}): Promise<ChainPayment | { error: string }> {
  const net = req.network ? payments.networks.find((n) => n.id === req.network) : payments.network;
  if (!net) return { error: `This wallet cannot pay on ${req.network}. It can on ${payments.networks.map((n) => n.name).join(' and ')}.` };
  const wallet = payments.wallet(req.botId);
  if (!wallet) return { error: 'This agent has no wallet. The person creates one in the agent’s settings, under Wallet.' };
  const to = normalisePayee(req.to);
  if (!to || !to.startsWith('0x')) return { error: `"${req.to}" is not an address. A transfer needs a 0x… address.` };
  if (to === wallet.address.toLowerCase()) return { error: 'That is this agent’s own address.' };
  const amount = toAtomic(req.amountUsdc, net.usdc.decimals);
  if (amount === null || amount <= 0n) return { error: `"${req.amountUsdc}" is not an amount of USDC, like 0.25.` };

  const data = usdcTransferData(to as `0x${string}`, amount);
  const plan: PaymentPlanDetail = {
    simulated: { ok: false, transfers: [] },
    verdict: { verdict: 'refuse', why: 'not judged yet' },
    ...(req.why ? { why: oneLine(req.why) } : {}),
  };
  const short = await shortOfUsdc(net, wallet.address, amount, deps);
  if (short) plan.simulated = { ok: false, error: short, transfers: [] };
  else try {
    const [sim] = await simulateCalls(net, [{ from: wallet.address, to: net.usdc.address, data }], deps);
    plan.simulated = {
      ok: Boolean(sim?.ok),
      ...(sim?.ok ? {} : { error: sim?.error ?? 'no result' }),
      transfers: sim ? transfersFromLogs(sim.logs, (a) => (a.toLowerCase() === net.usdc.address.toLowerCase() ? net.usdc.decimals : 18)) : [],
    };
  } catch (err) {
    plan.simulated = { ok: false, error: `could not simulate: ${message(err)}`, transfers: [] };
  }

  if (plan.simulated.ok) {
    try {
      const client = publicClient(net, deps);
      const [estimate, gasPrice, native] = await Promise.all([
        client.estimateGas({ account: wallet.address, to: net.usdc.address, data }),
        client.getGasPrice(),
        client.getBalance({ address: wallet.address }),
      ]);
      const limit = (estimate * GAS_MARGIN) / 100n;
      plan.gasLimit = limit.toString();
      const fee = limit * gasPrice;
      if (native < fee) {
        plan.simulated = { ...plan.simulated, ok: false, error: `the wallet has ${fromAtomic(native, 18)} ${net.native.symbol} on ${net.name} and needs about ${fromAtomic(fee, 18)} ${net.native.symbol} for gas` };
      }
    } catch (err) {
      plan.simulated = { ...plan.simulated, ok: false, error: `could not estimate gas: ${message(err)}` };
    }
  }

  const amountUsd = usdcToUsd(amount, net.usdc.decimals);
  plan.verdict = plan.simulated.ok
    ? payments.verdict(req.botId, { amountUsd, payTo: to, host: null, network: net.id, unattended: req.unattended })
    : { verdict: 'refuse', why: `The simulation says it would fail: ${plan.simulated.error}.` };

  return store.payments.record({
    botId: req.botId,
    runId: req.runId,
    kind: 'transfer',
    network: net.id,
    asset: net.usdc.address,
    amount: amount.toString(),
    amountUsd,
    from: wallet.address,
    payTo: to,
    host: null,
    unattended: req.unattended,
    status: plan.verdict.verdict === 'refuse' ? 'refused' : 'planned',
    plan,
  });
}

/** An agent's own words on the card: one line, so they can never look like one of the card's facts. */
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 200);

/** What the card and the bot are shown for a plan. Carries the plan id, which is how the act finds it. */
export function describePlan(payments: PaymentService, p: ChainPayment): string {
  const net = payments.networkOf(p);
  const amount = `${fromAtomic(BigInt(p.amount), net.usdc.decimals)} USDC`;
  const lines = [
    `Plan ${p.id}: pay ${amount} to ${p.payTo}${p.host ? ` (${p.host})` : ''} on ${net.name}, from this agent's wallet ${p.from}.`,
  ];
  if (p.plan.resource) lines.push(`For: ${p.plan.resource.url}${p.plan.resource.description ? ` -- ${p.plan.resource.description}` : ''}`);
  if (p.plan.simulated.ok) {
    const moves = p.plan.simulated.transfers.filter((t) => BigInt(t.delta) < 0n).length;
    lines.push(`Simulated on ${net.name}: succeeds${moves ? `, ${moves} transfer${moves === 1 ? '' : 's'}, exactly as planned` : ''}.`);
  } else {
    lines.push(`Simulated on ${net.name}: FAILS -- ${p.plan.simulated.error}.`);
  }
  if (p.plan.gasLimit) lines.push(`Gas limit ${p.plan.gasLimit} (estimate + 15%${net.native.symbol === 'MON' ? '; Monad charges the limit' : ''}).`);
  if (p.kind === 'x402') lines.push('Gas: paid by the facilitator. The agent signs a USDC authorization for exactly this amount and payee.');
  if (p.plan.why) lines.push(`Why: ${oneLine(p.plan.why)}`);
  lines.push(`Rules: ${p.plan.verdict.why}`);
  return lines.join('\n');
}

export interface ActResult {
  payment: ChainPayment;
  text: string;
}

export async function sendTransfer(payments: PaymentService, store: Store, botId: Id, planId: Id, unattended: boolean, deps: VerifyDeps = {}): Promise<ActResult> {
  /*
   * Read from the vault before the checks, so nothing runs between them and the send; judged below, where it always was.
   *
   * FOR THE BROKER AND THE SHELL SIGNER (vault hardening V2, V13): this order
   * is only right while a read cannot prompt and cannot fail. Once the vault
   * can ask the person or refuse, it must become check, read, check again:
   * a plan that is refused must never raise a prompt, and a vault error must
   * never be what the agent hears in place of the plan's own refusal.
   */
  const account = await payments.account(botId);
  const found = payments.actionable(botId, planId);
  if ('refused' in found) throw new Error(found.refused);
  const p = found.payment;
  const net = payments.networkOf(p);
  if (p.kind !== 'transfer') throw new Error(`Plan ${planId} is an x402 payment; paid_fetch acts on those.`);
  const v = payments.verdict(botId, { ...p, unattended });
  if (v.verdict === 'refuse') {
    store.payments.setStatus(p.id, 'refused', { verification: v.why });
    throw new Error(v.why);
  }
  if (!account) throw new Error('This agent’s key is not on this computer, so it cannot sign.');
  if (account.address.toLowerCase() !== p.from.toLowerCase()) throw new Error(WALLET_KEY_MISMATCH);

  // One send at a time for this wallet (sendQueue.ts), through to its receipt, so each reads a nonce the last one has used up.
  return oneSendAtATime(`${net.id}:${p.from.toLowerCase()}`, async () => {
    const still = payments.actionable(botId, p.id); // it may have been sent while this one waited its turn
    if ('refused' in still) throw new Error(still.refused);

    // Sign first, so the hash is known before anything is sent. Nothing has left this computer yet.
    const heard = watchBroadcasts(deps);
    const client = createWalletClient({ account, chain: chainFor(net), transport: transportFor(net, heard.deps) });
    let raw: Hex;
    let nonce: number | undefined;
    try {
      const request = await client.prepareTransactionRequest({
        to: net.usdc.address,
        data: usdcTransferData(p.payTo as `0x${string}`, BigInt(p.amount)),
        ...(p.plan.gasLimit ? { gas: BigInt(p.plan.gasLimit) } : {}),
      });
      nonce = request.nonce;
      raw = await client.signTransaction(request as Parameters<typeof client.signTransaction>[0]);
    } catch (err) {
      return notSent(store, p.id, message(err), 'planned');
    }
    const hash = keccak256(raw);

    // The checks above ran before an await, so they are a courtesy. This is the one that holds.
    payments.claim(botId, p.id, unattended, hash, nonce);
    try {
      await client.sendRawTransaction({ serializedTransaction: raw });
    } catch (err) {
      // The error is only what the last RPC tried said. It did not go out only if every try was
      // answered with a clear no, and no RPC has heard of it. If any try may have been taken,
      // "no RPC has heard of it" proves nothing this soon: it stays sent, and settle.ts decides later.
      const refusal = refusedByNode(err);
      if (refusal && heard.everyTryRefused() && (await seenOnChain(net, hash, deps)) === 'nowhere') return notSent(store, p.id, refusal, 'sent');
      // No answer (a timeout, a dropped connection), or the network has it after all:
      // the transaction may be out. Keep it counted and look for it.
      const looked = await verifyPayment(payments, store, p.id, hash, deps);
      if (looked.payment.status !== 'sent') return looked;
      const text = `The network did not confirm the send (${nodeSaid(err)}), so it may still go through. It stays counted against today’s limit. Check it with check_transaction: ${explorerTx(net, hash)}`;
      return { payment: store.payments.setStatus(p.id, 'sent', { verification: text }), text };
    }
    return verifyPayment(payments, store, p.id, hash, deps);
  });
}

/** A send that certainly did not happen: mark it failed, which frees its allowance. */
function notSent(store: Store, id: Id, why: string, from: 'planned' | 'sent'): ActResult {
  const verification = `Not sent: ${why}`;
  // From `planned` only if it still is: another send of the same plan may have taken it meanwhile.
  const failed = from === 'planned' ? store.payments.claim(id, 'failed', { verification }) : store.payments.setStatus(id, 'failed', { verification });
  if (!failed) throw new Error(`Plan ${id} is ${store.payments.get(id)?.status ?? 'gone'}, so it cannot be acted on again. Make a new plan.`);
  return { payment: failed, text: `${verification}. No money moved.` };
}

/**
 * What a node said when it refused the broadcast, or null when it did not
 * answer. "Already known" is an answer too, but it is what a second try hears
 * after a first one got through unheard, so it is not a refusal. A refusal is
 * still only one RPC's word: the caller checks that no RPC has the transaction.
 */
function refusedByNode(err: unknown): string | null {
  if (!(err instanceof BaseError) || !err.walk((e) => e instanceof RpcRequestError)) return null;
  const why = nodeSaid(err);
  return ALREADY_KNOWN_RE.test(why) ? null : why;
}

/** The node's own words when it gave any, which say more than viem's summary of the error code. */
function nodeSaid(err: unknown): string {
  return err instanceof BaseError && err.details ? err.details.split('\n')[0]!.slice(0, 300) : message(err);
}

/** For tests: `waitMs` shortens the wait for a receipt. */
type VerifyDeps = ChainDeps & { waitMs?: number };

/** Read the receipt and check it against the plan. */
export async function verifyPayment(payments: PaymentService, store: Store, paymentId: Id, hash: `0x${string}`, deps: VerifyDeps = {}): Promise<ActResult> {
  const p = store.payments.get(paymentId);
  if (!p) throw new Error(`payment not found: ${paymentId}`);
  const net = payments.networkOf(p);
  const receipt = await readReceipt(net, hash, { ...deps, waitMs: deps.waitMs ?? 20_000 });
  const link = explorerTx(net, hash);
  let status: ChainPayment['status'];
  let verification: string;
  if (receipt.status === 'missing') {
    status = 'sent';
    verification = `Sent, but no receipt yet after 20 s. Check it with check_transaction: ${link}`;
  } else if (!receipt.ok && p.kind === 'x402') {
    // The hash is only what the seller said. Its signed payment is still out there (settle.ts).
    status = 'sent';
    verification = `The seller named a transaction that reverted. ${link}`;
  } else if (!receipt.ok) {
    status = 'failed';
    verification = `The transaction reverted on chain: no USDC moved. ${link}`;
  } else if (sawTransfer(receipt.transfers, p.asset, p.from, p.payTo, BigInt(p.amount))) {
    status = 'verified';
    verification = `Verified on ${net.name} in block ${receipt.blockNumber}: ${fromAtomic(BigInt(p.amount), net.usdc.decimals)} USDC from ${p.from} to ${p.payTo}, as planned. ${link}`;
  } else {
    status = 'mismatch';
    verification = `MISMATCH: the transaction succeeded but its transfers are not the plan (${fromAtomic(BigInt(p.amount), net.usdc.decimals)} USDC from ${p.from} to ${p.payTo}). Tell the person. ${link}`;
  }
  const own = p.kind !== 'x402' || receipt.status !== 'reverted';
  const payment = store.payments.setStatus(p.id, status, { ...(own ? { txHash: hash } : {}), verification });
  return { payment, text: verification };
}

/** "the wallet holds 0 USDC on ${net.name} and this needs 0.05": said before a simulation would only say "reverted". */
export async function shortOfUsdc(net: PaymentNetwork, address: `0x${string}`, amount: bigint, deps: ChainDeps): Promise<string | null> {
  try {
    const { usdc } = await balancesOf(net, address, deps);
    if (usdc >= amount) return null;
    return `the wallet holds ${fromAtomic(usdc, net.usdc.decimals)} USDC on ${net.name} and this needs ${fromAtomic(amount, net.usdc.decimals)}${net.testnet ? ' (test USDC: faucet.circle.com)' : ''}`;
  } catch {
    return null; // the simulation will say what it can
  }
}

function message(err: unknown): string {
  const m = err instanceof Error ? ((err as { shortMessage?: string }).shortMessage ?? err.message) : String(err);
  return m.split('\n')[0]!.slice(0, 300);
}
