/**
 * The payment tools a bot gets when Agent payments is on in Settings.
 *
 * Plan → Act → Verify is the shape of every one that moves money:
 *
 *   - `plan_payment` plans a transfer and returns a plan id. Reading only.
 *   - `send_payment` acts on a plan id. Its approval card IS the plan
 *     (`detailFor`), and the act refuses unless the plan on the card is the
 *     plan it was given. Then it verifies on chain.
 *   - `paid_fetch` does all three for an x402 resource in one call: the card
 *     is the plan read from the seller's 402 and simulated on chain.
 *
 * The policy (allowance, card, refusal) is not in here: it is
 * `PaymentService.policy`, reached through `Orchestrator.policyFor`, so a tool
 * cannot talk itself past it.
 */
import { explorerAddress, explorerTx, fromAtomic, type Id, type LocalToolSpec } from '@harness/core';
import type { Store } from '@harness/store';
import { describeTransfers, publicClient, readReceipt } from './chain.js';
import { searchBazaar } from './discover.js';
import { PLAN_ID_RE, type PaymentService } from './service.js';
import { settleOne, settleSent } from './settle.js';
import { describePlan, planTransfer, sendTransfer } from './transfer.js';
import { checkUrl, payX402, planX402, type HttpDeps } from './x402.js';

/** The most a plan or an approval card waits for unconfirmed payments to be looked at again. A network that hangs must not hold a card up. */
const SETTLE_BUDGET_MS = 3_000;

export const PAYMENT_TOOLS = ['wallet_status', 'find_paid_services', 'plan_payment', 'send_payment', 'paid_fetch', 'check_transaction'] as const;

export interface PaymentToolContext {
  payments: PaymentService;
  store: Store;
  botId: Id;
  runId: () => Id | null;
  isUnattended: () => boolean;
  deps?: HttpDeps;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (a: unknown): Record<string, unknown> => (a && typeof a === 'object' ? (a as Record<string, unknown>) : {});

export function buildPaymentTools(ctx: PaymentToolContext): LocalToolSpec[] {
  const { payments, store } = ctx;
  const net = payments.network;
  const nets = payments.networks;
  const names = nets.map((n) => n.name).join(' and ');
  const deps = ctx.deps ?? {};

  const noWallet = (): string =>
    'This agent has no wallet yet. Tell the person: in this agent’s settings, open Wallet and press Create wallet, then fund it from the testnet faucets shown there.';

  return [
    {
      name: 'wallet_status',
      description:
        `Your own wallet, one address on ${names}: what it holds on each (USDC to pay with, and the network’s coin for the fee of a transfer; a service needs no fee), your spending rules and ` +
        'what you have spent today. Read this before planning a payment. You cannot change the rules; the person can, in your Wallet settings.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        const view = await payments.view(ctx.botId);
        if (!view.wallet) return { wallet: null, note: noWallet() };
        return {
          address: view.wallet.address,
          balances: Object.fromEntries(view.on.map((b) => [b.network.name, b.error ?? { USDC: b.usdc, [b.network.native.symbol]: b.native, explorer: explorerAddress(b.network, view.wallet!.address) }])),
          rules: view.wallet.rules,
          spentTodayUsd: Math.round(view.spent.todayUsd * 1e6) / 1e6,
          recent: view.payments.slice(0, 5).map((p) => ({ plan: p.id, status: p.status, network: payments.networkOf(p).name, usdc: fromAtomic(BigInt(p.amount), 6), payTo: p.host ?? p.payTo, tx: p.txHash })),
          ...(net.testnet ? { testnet: 'Test money only.', faucets: Object.fromEntries(nets.map((n) => [n.name, n.faucets])) } : {}),
        };
      },
    },
    {
      name: 'find_paid_services',
      description:
        'Search the x402 Bazaar for agent-callable paid APIs and services (data, search, inference, tools), with their prices. ' +
        `The ones marked payable come first: they take USDC on ${names}, where your wallet is. Then call one with paid_fetch.`,
      readOnly: true,
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'What you need, in a few words: "token prices", "wallet balances", "web search".' } },
        required: ['query'],
      },
      handler: async (args) => {
        const q = str(obj(args).query).trim();
        if (!q) throw new Error('Say what to search for.');
        const found = await searchBazaar(q, { limit: 20 });
        return {
          query: q,
          results: found.slice(0, 12),
          note:
            found.length === 0
              ? 'Nothing listed for that. Try other words.'
              : `${found.filter((f) => f.payable).length} of ${found.length} can be paid from your wallet.${net.testnet ? ' Your wallet holds test money, so the others, which want real money, cannot be paid yet.' : ''}`,
        };
      },
    },
    {
      name: 'plan_payment',
      description:
        `Plan a USDC payment from your wallet to an address, on ${net.name} unless you say another network. Nothing is sent: the transfer is simulated on chain, ` +
        'gas is estimated, and your spending rules are checked. Returns a plan id and what will happen. To pay, call send_payment with that plan id.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'The 0x… address to pay.' },
          amount_usdc: { type: 'string', description: 'How much USDC, like "0.25".' },
          network: { type: 'string', enum: nets.map((n) => n.name), description: `Which network the address is on. ${net.name} unless you were told another.` },
          why: { type: 'string', description: 'What the payment is for, in a sentence the person will read.' },
        },
        required: ['to', 'amount_usdc', 'why'],
      },
      handler: async (args) => {
        const a = obj(args);
        if (!payments.wallet(ctx.botId)) return { planned: false, note: noWallet() };
        await settleSent(payments, store, ctx.botId, deps, SETTLE_BUDGET_MS); // a send left unconfirmed is looked at again before it is counted
        const plan = await planTransfer(payments, store, { botId: ctx.botId, runId: ctx.runId(), to: str(a.to), amountUsdc: str(a.amount_usdc), ...(str(a.network) ? { network: nets.find((n) => n.name.toLowerCase() === str(a.network).trim().toLowerCase())?.id ?? str(a.network) } : {}), why: str(a.why), unattended: ctx.isUnattended() }, deps);
        if ('error' in plan) return { planned: false, error: plan.error };
        return {
          planned: plan.status === 'planned',
          plan_id: plan.id,
          plan: describePlan(payments, plan),
          next: plan.status === 'planned' ? `Call send_payment with plan_id ${plan.id} to pay. The plan is good for 15 minutes.` : 'This payment cannot be made as planned. Tell the person why.',
        };
      },
    },
    {
      name: 'send_payment',
      kind: 'payment',
      description:
        'Pay a plan made by plan_payment: signs with your wallet, sends it, and verifies the receipt on chain against the plan. ' +
        'Small payments inside your rules go ahead; larger ones show the person the plan to approve. Reports the transaction link and whether it matched.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: { plan_id: { type: 'string', description: 'The plan id from plan_payment (pay_…).' } },
        required: ['plan_id'],
      },
      targetFor: (args) => str(obj(args).plan_id),
      intentionFor: () => 'Send a payment',
      detailFor: async (args) => {
        const id = str(obj(args).plan_id);
        await settleSent(payments, store, ctx.botId, deps, SETTLE_BUDGET_MS);
        const found = payments.actionable(ctx.botId, id);
        if ('refused' in found) throw new Error(found.refused);
        return describePlan(payments, found.payment);
      },
      handler: async (args, shown) => {
        const id = str(obj(args).plan_id);
        if (PLAN_ID_RE.exec(shown?.detail ?? '')?.[1] !== id) throw new Error('A payment is only sent with its plan on the approval card. Nothing was sent.');
        const result = await sendTransfer(payments, store, ctx.botId, id, ctx.isUnattended(), deps);
        return { status: result.payment.status, tx: result.payment.txHash, receipt: result.text };
      },
    },
    {
      name: 'paid_fetch',
      kind: 'payment',
      description:
        'Fetch a URL that may charge per request with x402. If it asks for payment, the app plans it (the seller’s price, ' +
        'simulated on the network first), pays it from your wallet within your rules, verifies the settlement on chain, and returns ' +
        'the response with the receipt. If it asks for nothing, you just get the response. Set max_usdc to the most this is worth to you.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The https URL (a local http://localhost one works on the testnet).' },
          method: { type: 'string', enum: ['GET', 'POST'], description: 'GET unless the service says POST.' },
          body: { type: 'string', description: 'For POST: a JSON body.' },
          max_usdc: { type: 'number', description: 'The most to pay for this one request, in USDC.' },
          why: { type: 'string', description: 'What you need it for, in a sentence the person will read.' },
        },
        required: ['url', 'max_usdc', 'why'],
      },
      targetFor: (args) => {
        const u = checkUrl(str(obj(args).url), net.testnet);
        return typeof u === 'string' ? str(obj(args).url) : u.host;
      },
      intentionFor: (args) => {
        const u = checkUrl(str(obj(args).url), net.testnet);
        return `Pay for a request to ${typeof u === 'string' ? 'a service' : u.host}`;
      },
      detailFor: async (args) => {
        const a = obj(args);
        await settleSent(payments, store, ctx.botId, deps, SETTLE_BUDGET_MS);
        const plan = await planX402(
          payments,
          store,
          {
            botId: ctx.botId,
            runId: ctx.runId(),
            url: str(a.url),
            method: str(a.method).toUpperCase() === 'POST' ? 'POST' : 'GET',
            body: typeof a.body === 'string' ? a.body : null,
            maxUsdc: typeof a.max_usdc === 'number' && a.max_usdc > 0 ? a.max_usdc : 0,
            unattended: ctx.isUnattended(),
          },
          deps,
        );
        if (plan.kind === 'error') throw new Error(plan.error);
        if (plan.kind === 'free') return `No payment needed: ${str(a.url)} answered ${plan.status} without asking for one.`;
        const text = describePlan(payments, { ...plan.payment, plan: { ...plan.payment.plan, why: str(a.why) } });
        if (plan.payment.status !== 'planned') throw new Error(`${text}\nNot paid. Tell the person why.`);
        return text;
      },
      handler: async (args, shown) => {
        const a = obj(args);
        const detail = shown?.detail ?? '';
        const method = str(a.method).toUpperCase() === 'POST' ? 'POST' : 'GET';
        if (/^No payment needed\b/.test(detail)) {
          const free = await planX402(payments, store, { botId: ctx.botId, runId: ctx.runId(), url: str(a.url), method, body: typeof a.body === 'string' ? a.body : null, maxUsdc: 0, unattended: ctx.isUnattended() }, deps);
          if (free.kind === 'free') return { paid: false, status: free.status, content: free.text };
          throw new Error('It asked for payment on the second try but not the first. Nothing was paid; call paid_fetch again.');
        }
        const id = PLAN_ID_RE.exec(detail)?.[1];
        if (!id) throw new Error('A payment is only made with its plan on the approval card. Nothing was paid.');
        const out = await payX402(payments, store, ctx.botId, id, ctx.isUnattended(), deps);
        return { paid: out.payment.status === 'verified', status: out.status, payment: out.payment.status, tx: out.payment.txHash, receipt: out.receipt, content: out.text };
      },
    },
    {
      name: 'check_transaction',
      description: `Read a transaction on ${names}: whether it succeeded, its block, and the token transfers in it. For one of your own payments it also settles the payment when the chain can say what became of it, and says so when it cannot.`,
      readOnly: true,
      parameters: {
        type: 'object',
        properties: { tx_hash: { type: 'string', description: 'The 0x… transaction hash.' } },
        required: ['tx_hash'],
      },
      handler: async (args) => {
        const hash = str(obj(args).tx_hash).trim();
        if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('That is not a transaction hash (0x and 64 hex characters).');
        // One of this agent's own payments, left as sent (or failed, and now found): say what became of it, and record it.
        const own = store.payments.byTxHash(hash.toLowerCase());
        const settled = own && own.botId === ctx.botId ? await settleOne(payments, store, own, deps).catch(() => null) : null;
        const payment = settled ? { payment: settled.payment.status, receipt: settled.text } : {};
        /* Its own payment says which network. Any other hash could be on either. */
        const where = own ? [payments.networkOf(own)] : nets;
        for (const at of where) {
          const r = await readReceipt(at, hash as `0x${string}`, deps);
          if (r.status === 'missing') continue;
          return {
            ...payment,
            network: at.name,
            status: r.status,
            block: r.blockNumber?.toString() ?? null,
            transfers: describeTransfers(at, r.transfers, (x) => x),
            explorer: explorerTx(at, hash),
          };
        }
        const waiting = await Promise.all(where.map((at) => publicClient(at, deps).getTransaction({ hash: hash as `0x${string}` }).then(() => true, () => false)));
        const pending = waiting.includes(true);
        return { found: pending, status: pending ? 'pending' : 'not found', ...payment };
      },
    },
  ];
}
