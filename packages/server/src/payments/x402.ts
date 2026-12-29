/**
 * x402 v2, as a buyer: a 402 becomes a plan, the plan is simulated on chain,
 * and only then is the signed authorization sent.
 *
 * plan:   request the resource; on 402, read what the seller accepts
 *         (PAYMENT-REQUIRED), pick USDC on a network of ours with the `exact`
 *         scheme, sign the EIP-3009 authorization HERE (it never leaves the
 *         computer at this point), and simulate exactly the call the
 *         facilitator would make with it -- transferWithAuthorization, from
 *         the facilitator's own signer -- to see the transfer it produces.
 * act:    re-judge, then repeat the request with PAYMENT-SIGNATURE.
 * verify: read the settlement transaction from PAYMENT-RESPONSE and check its
 *         receipt for the Transfer the plan predicted. Without such a receipt
 *         the payment is not called failed on the seller's word: the seller
 *         holds the authorization and can settle it until it runs out. It
 *         stays `sent`, and counted, until USDC says whether it was used
 *         (settle.ts).
 *
 * The signed payload is kept in memory only, keyed by plan id, for as long as
 * the plan may be acted on. It is a bearer instrument for exactly one payment
 * of exactly the planned amount to exactly the planned payee, and it is never
 * written to disk or shown to the model. The plan keeps the authorization's
 * nonce and end time, which are worth nothing without the signature.
 */
import { encodeFunctionData, getAddress, parseSignature, type Hex } from 'viem';
import { x402Client } from '@x402/core/client';
import { x402HTTPClient } from '@x402/core/client';
import { registerExactEvmScheme } from '@x402/evm/exact/client';
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { fromAtomic, usdcToUsd, type ChainPayment, type Id, type PaymentNetwork, type PaymentPlanDetail } from '@harness/core';
import type { Store } from '@harness/store';
import { networkName } from './discover.js';
import { simulateCalls, transfersFromLogs, type ChainDeps } from './chain.js';
import { madeOnAnEarlierDay, PLAN_TTL_MS, type PaymentService } from './service.js';
import { settleOne } from './settle.js';
import { shortOfUsdc, verifyPayment, type ActResult } from './transfer.js';

const EIP3009_ABI = [
  {
    type: 'function',
    name: 'transferWithAuthorization',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'v', type: 'uint8' },
      { name: 'r', type: 'bytes32' },
      { name: 's', type: 'bytes32' },
    ],
    outputs: [],
  },
] as const;

/** Who the simulation says is asking: Monad's facilitator's signer. Anybody may hand USDC a signed authorization, so it is the same on every network. */
const SIMULATED_SENDER = '0x7f6a2850669202519f0FE8aa912451238820Db86';

const MAX_BODY_BYTES = 512 * 1024;
const MAX_TEXT_CHARS = 20_000;

export interface PaidRequest {
  botId: Id;
  runId: Id | null;
  url: string;
  method: 'GET' | 'POST';
  body: string | null;
  /** The most the bot said it will pay for this, in USDC. */
  maxUsdc: number;
  unattended: boolean;
}

interface Held {
  payload: PaymentPayload;
  req: Pick<PaidRequest, 'url' | 'method' | 'body'>;
  until: number;
}

/** Signed payloads waiting to be acted on, by plan id. Memory only. */
const held = new Map<Id, Held>();

function sweep(): void {
  const now = Date.now();
  for (const [id, h] of held) if (h.until < now) held.delete(id);
}

export interface HttpDeps extends ChainDeps {
  /** Tests and the demo seller: let loopback through on a testnet. */
  allowLoopback?: boolean;
}

/** Only public https -- and, on a testnet, your own computer, so a person can test their own paid endpoint. */
export function checkUrl(raw: string, testnet: boolean): URL | string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `"${raw}" is not a URL.`;
  }
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (loopback && testnet) return u;
  if (u.protocol !== 'https:') return 'Only https addresses can be paid.';
  if (/^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(u.hostname) || u.hostname.endsWith('.local') || u.hostname === 'localhost') {
    return 'That address is on a private network.';
  }
  return u;
}

async function request(url: string, req: Pick<PaidRequest, 'method' | 'body'>, headers: Record<string, string>, deps: HttpDeps) {
  const f = deps.fetchImpl ?? fetch;
  const res = await f(url, {
    method: req.method,
    headers: { accept: 'application/json, text/plain, text/html;q=0.8, */*;q=0.5', ...(req.body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(req.body && req.method === 'POST' ? { body: req.body } : {}),
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.subarray(0, MAX_BODY_BYTES).toString('utf8');
  return { res, text };
}

async function clientFor(payments: PaymentService, botId: Id): Promise<x402HTTPClient | null> {
  const account = await payments.account(botId);
  if (!account) return null;
  const core = new x402Client();
  registerExactEvmScheme(core, { signer: account, networks: payments.networks.map((n) => n.id as `eip155:${number}`) });
  return new x402HTTPClient(core);
}

export type PlanX402Result =
  | { kind: 'free'; status: number; text: string }
  | { kind: 'plan'; payment: ChainPayment }
  | { kind: 'error'; error: string };

export async function planX402(payments: PaymentService, store: Store, req: PaidRequest, deps: HttpDeps = {}): Promise<PlanX402Result> {
  sweep();
  const url = checkUrl(req.url, payments.network.testnet);
  if (typeof url === 'string') return { kind: 'error', error: url };
  const wallet = payments.wallet(req.botId);
  if (!wallet) return { kind: 'error', error: 'This agent has no wallet. The person creates one in the agent’s settings, under Wallet.' };

  let first: Awaited<ReturnType<typeof request>>;
  try {
    first = await request(url.toString(), req, {}, deps);
  } catch (err) {
    return { kind: 'error', error: `Could not reach ${url.host}: ${(err as Error).message}` };
  }
  if (first.res.status !== 402) return { kind: 'free', status: first.res.status, text: first.text.slice(0, MAX_TEXT_CHARS) };

  const http = await clientFor(payments, req.botId);
  if (!http) return { kind: 'error', error: 'This agent’s key is not on this computer, so it cannot sign.' };
  let required: PaymentRequired;
  try {
    let body: unknown = undefined;
    try {
      body = JSON.parse(first.text);
    } catch {
      /* v2 carries it in the header; a v1 body is JSON when it is there at all */
    }
    required = http.getPaymentRequiredResponse((n) => first.res.headers.get(n), body);
  } catch (err) {
    return { kind: 'error', error: `${url.host} answered 402 but not in a form x402 can read: ${(err as Error).message}` };
  }

  /* Every way of paying that is both the seller's and ours, in our order. */
  const ways = payments.networks.flatMap((net) => {
    const pick = required.accepts.find((a) => a.network === net.id && a.scheme === 'exact' && a.asset.toLowerCase() === net.usdc.address.toLowerCase());
    return pick ? [{ net, pick, short: null as string | null }] : [];
  });
  if (ways.length === 0) {
    const offered = [...new Set(required.accepts.map((a) => `${a.scheme} on ${networkName(a.network)}`))].slice(0, 6).join(', ') || 'nothing';
    return { kind: 'error', error: `${url.host} does not take USDC on ${payments.networks.map((n) => n.name).join(' or ')} (exact). It accepts: ${offered}.` };
  }
  for (const w of ways) w.short = await shortOfUsdc(w.net, wallet.address, BigInt(w.pick.amount), deps);
  /* Where the money is. With none of them holding enough, the first says how much is missing. */
  const { net, pick, short } = ways.find((w) => w.short === null) ?? ways[0]!;
  const amount = BigInt(pick.amount);
  const amountUsd = usdcToUsd(amount, net.usdc.decimals);
  const resource = { url: url.toString(), ...(required.resource?.description ? { description: String(required.resource.description).slice(0, 200) } : {}) };

  const plan: PaymentPlanDetail = {
    simulated: { ok: false, transfers: [] },
    resource,
    verdict: { verdict: 'refuse', why: 'not judged yet' },
  };
  let payload: PaymentPayload | null = null;
  if (amountUsd > req.maxUsdc) {
    plan.simulated = { ok: false, error: `the seller asks ${fromAtomic(amount, net.usdc.decimals)} USDC, over the ${req.maxUsdc} USDC this call allowed`, transfers: [] };
  } else {
    try {
      if (short) {
        plan.simulated = { ok: false, error: short, transfers: [] };
      } else {
        payload = await http.createPaymentPayload({ ...required, accepts: [pick] });
        plan.simulated = await simulateAuthorization(net, payload, deps);
        const auth = (payload.payload as { authorization?: { nonce?: string; validBefore?: string } }).authorization;
        if (auth?.nonce && auth.validBefore) plan.authorization = { nonce: auth.nonce as Hex, validBefore: Number(auth.validBefore) };
      }
    } catch (err) {
      plan.simulated = { ok: false, error: `could not sign or simulate the payment: ${(err as Error).message.split('\n')[0]}`, transfers: [] };
    }
  }
  plan.verdict = plan.simulated.ok
    ? payments.verdict(req.botId, { amountUsd, payTo: pick.payTo, host: url.hostname, network: net.id, unattended: req.unattended })
    : { verdict: 'refuse', why: `The simulation says it would fail: ${plan.simulated.error}.` };

  const payment = store.payments.record({
    botId: req.botId,
    runId: req.runId,
    kind: 'x402',
    network: net.id,
    asset: net.usdc.address,
    amount: amount.toString(),
    amountUsd,
    from: wallet.address,
    payTo: getAddress(pick.payTo).toLowerCase(),
    host: url.hostname,
    unattended: req.unattended,
    status: plan.verdict.verdict === 'refuse' ? 'refused' : 'planned',
    plan,
  });
  if (payload && payment.status === 'planned') {
    held.set(payment.id, { payload, req: { url: url.toString(), method: req.method, body: req.body }, until: Date.now() + PLAN_TTL_MS });
  }
  return { kind: 'plan', payment };
}

/** Simulate the facilitator's transferWithAuthorization with this exact signature. */
async function simulateAuthorization(net: PaymentNetwork, payload: PaymentPayload, deps: ChainDeps): Promise<PaymentPlanDetail['simulated']> {
  const p = payload.payload as { signature?: string; authorization?: Record<string, string> };
  const auth = p.authorization;
  if (!p.signature || !auth) return { ok: false, error: 'the payment is not an EIP-3009 authorization', transfers: [] };
  const sig = parseSignature(p.signature as Hex);
  const data = encodeFunctionData({
    abi: EIP3009_ABI,
    functionName: 'transferWithAuthorization',
    args: [
      getAddress(auth.from!),
      getAddress(auth.to!),
      BigInt(auth.value!),
      BigInt(auth.validAfter!),
      BigInt(auth.validBefore!),
      auth.nonce as Hex,
      Number(sig.v ?? BigInt(sig.yParity + 27)),
      sig.r,
      sig.s,
    ],
  });
  const [sim] = await simulateCalls(net, [{ from: SIMULATED_SENDER, to: net.usdc.address, data }], deps);
  const transfers = sim ? transfersFromLogs(sim.logs, (a) => (a.toLowerCase() === net.usdc.address.toLowerCase() ? net.usdc.decimals : 18)) : [];
  return { ok: Boolean(sim?.ok), ...(sim?.ok ? {} : { error: sim?.error ?? 'no result' }), transfers };
}

export interface PaidResponse {
  payment: ChainPayment;
  status: number;
  text: string;
  receipt: string;
}

export async function payX402(payments: PaymentService, store: Store, botId: Id, planId: Id, unattended: boolean, deps: HttpDeps = {}): Promise<PaidResponse> {
  sweep();
  /*
   * The signer is read from the vault first, and that is the only wait: from
   * `actionable` to `setStatus(sent)` below nothing else can run, so the same
   * plan cannot pass these checks twice. Whether there is a signer is still
   * answered where it always was, after the plan's own refusals.
   *
   * FOR THE BROKER AND THE SHELL SIGNER (vault hardening V2, V13): this order
   * is only right while a read cannot prompt and cannot fail. Once the vault
   * can ask the person or refuse, it must become check, read, check again:
   * a plan that is refused must never raise a prompt, and a vault error must
   * never be what the agent hears in place of the plan's own refusal.
   */
  const http = await clientFor(payments, botId);
  const found = payments.actionable(botId, planId);
  if ('refused' in found) throw new Error(found.refused);
  const p = found.payment;
  if (p.kind !== 'x402') throw new Error(`Plan ${planId} is a transfer; send_payment acts on those.`);
  const stale = madeOnAnEarlierDay(p);
  if (stale) {
    held.delete(p.id);
    store.payments.setStatus(p.id, 'expired', { verification: stale });
    throw new Error(stale);
  }
  const h = held.get(p.id);
  if (!h) {
    store.payments.setStatus(p.id, 'expired', { verification: 'The signed authorization is gone (the app restarted, or it expired). Nothing was sent.' });
    throw new Error('This plan’s signed authorization is gone (the app restarted or it expired). Plan again; nothing was paid.');
  }
  const v = payments.verdict(botId, { ...p, unattended });
  if (v.verdict === 'refuse') {
    held.delete(p.id);
    store.payments.setStatus(p.id, 'refused', { verification: v.why });
    throw new Error(v.why);
  }
  if (!http) throw new Error('This agent’s key is not on this computer, so it cannot sign.');

  held.delete(p.id); // one use, whatever happens next
  store.payments.setStatus(p.id, 'sent');
  payments.sending(p);
  let out: Awaited<ReturnType<typeof request>>;
  try {
    out = await request(h.req.url, h.req, http.encodePaymentSignatureHeader(h.payload), deps);
  } catch (err) {
    const left = await unproven(payments, store, p, `The seller did not answer the paid request: ${(err as Error).message}.`, deps);
    return { payment: left.payment, status: 0, text: '', receipt: left.text };
  }

  let tx: string | null = null;
  let settleError: string | null = null;
  try {
    const settle = http.getPaymentSettleResponse((n) => out.res.headers.get(n));
    if (settle.success && settle.transaction) tx = settle.transaction;
    else settleError = settle.errorReason ?? settle.errorMessage ?? 'the seller reported the payment did not settle';
  } catch {
    settleError = out.res.status === 402 ? 'the seller answered 402 again: it did not accept the payment' : 'the seller sent no settlement receipt';
  }
  let done: ActResult;
  if (!tx) {
    done = await unproven(payments, store, p, `Not settled: ${settleError}. (HTTP ${out.res.status})`, deps);
  } else {
    done = await verifyPayment(payments, store, p.id, tx as `0x${string}`, deps);
    if (done.payment.status === 'sent') done = await unproven(payments, store, p, done.text, deps);
  }
  return { payment: done.payment, status: out.res.status, text: out.text.slice(0, MAX_TEXT_CHARS), receipt: done.text };
}

/**
 * The seller has the signed payment and no receipt proves what it did with it.
 * Ask the chain once now; while it cannot say, the payment stays `sent`, so it
 * counts against the day's limits. settleSent looks again before the next plan.
 */
async function unproven(payments: PaymentService, store: Store, p: ChainPayment, why: string, deps: HttpDeps): Promise<ActResult> {
  const until = p.plan.authorization ? ` until ${new Date(p.plan.authorization.validBefore * 1000).toISOString()}` : '';
  const text = `${why} The seller has the signed payment and can still take it${until}, so it stays counted against today’s limit.`;
  const payment = store.payments.setStatus(p.id, 'sent', { verification: text });
  return (await settleOne(payments, store, payment, deps).catch(() => null)) ?? { payment, text };
}

/** For tests: forget every held authorization. */
export function __clearHeld(): void {
  held.clear();
}
