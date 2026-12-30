import { searchBazaar } from './discover.js';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, erc20Abi, keccak256, parseTransaction, pad, toHex, type Hex } from 'viem';
import { encodePaymentRequiredHeader, encodePaymentResponseHeader, decodePaymentSignatureHeader } from '@x402/core/http';
import { BASE_SEPOLIA, DEFAULT_SPENDING_RULES, MONAD_TESTNET, type PaymentNetwork, type MoneyMove, type PermissionAsk } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { memoryVault } from '../vault.js';
import { TRANSFER_TOPIC } from './chain.js';
import { PaymentService } from './service.js';
import { MyMoney } from './mine.js';
import { buildPaymentTools } from './tools.js';
import { sendTransfer, verifyPayment } from './transfer.js';
import { settleSent } from './settle.js';
import { __clearHeld } from './x402.js';

/*
 * A fake Monad testnet: enough JSON-RPC for viem to read balances, simulate,
 * estimate, sign and send, and for the app to read receipts back. The x402
 * seller below is a real HTTP server speaking x402 v2 headers, and the bot's
 * side is the real @x402 client signing a real EIP-3009 authorization.
 */
const USDC = MONAD_TESTNET.usdc.address.toLowerCase();
const PAYEE = '0x00000000000000000000000000000000000000b2';
const word = (v: bigint) => pad(toHex(v), { size: 32 });
const topicAddr = (a: string) => pad(a as Hex, { size: 32 }).toLowerCase();

interface Chain {
  usdc: Map<string, bigint>;
  /** The same, on Base. */
  onBase: Map<string, bigint>;
  native: Map<string, bigint>;
  receipts: Map<string, { status: '0x1' | '0x0'; logs: { address: string; topics: string[]; data: string }[] }>;
  simulateRevert: string | null;
  sent: string[];
  /** What was broadcast, whole. */
  raws: Hex[];
  /** Broadcasts that reached the node, held or not. */
  arrived: number;
  /** While set, a broadcast waits here before the node acts on it: a send held open. */
  hold: Promise<void> | null;
  /** What the node does with a broadcast: take it, refuse it, take it and lose the reply, or never get it at all. */
  broadcast: 'ok' | 'refuse' | 'lose-reply' | 'drop';
  /** What a refusing node says. */
  refusal: { code: number; message: string };
  /** What a node says to a transaction it already has (a second try after a lost reply). */
  resent: { code: number; message: string };
  /** Transactions this wallet made that the test did not send: they use up nonces. */
  nonceBase: number;
  blocks: number;
  /** True: the RPCs trail the chain. They have no receipt for, and have not heard of, what was sent. */
  lag: boolean;
  /** False: transactions are taken but not in a block yet, so there is no receipt. */
  mined: boolean;
  /** EIP-3009 nonces USDC has seen used: a signed authorization that was settled. */
  usedAuth: Set<string>;
}
let chain: Chain;
/** The network being asked: every answer below is that one's. */
let at: PaymentNetwork = MONAD_TESTNET;
const held = (who: string): bigint => (at === BASE_SEPOLIA ? chain.onBase : chain.usdc).get(who.toLowerCase()) ?? 0n;

function transferLog(from: string, to: string, value: bigint) {
  return { address: at.usdc.address.toLowerCase(), topics: [TRANSFER_TOPIC, topicAddr(from), topicAddr(to)], data: word(value) };
}

/** Effects of a call on USDC: transfer, or transferWithAuthorization (EIP-3009). */
function effect(from: string, data: Hex): { logs: ReturnType<typeof transferLog>[]; revert?: string } {
  if (data.startsWith('0xa9059cbb')) {
    const { args } = decodeFunctionData({ abi: erc20Abi, data });
    const [to, value] = args as [string, bigint];
    if (held(from) < value) return { logs: [], revert: 'ERC20: transfer amount exceeds balance' };
    return { logs: [transferLog(from.toLowerCase(), to.toLowerCase(), value)] };
  }
  if (data.startsWith('0xe3ee160e')) {
    // transferWithAuthorization(from, to, value, validAfter, validBefore, nonce, v, r, s)
    const body = data.slice(10);
    const arg = (i: number) => body.slice(i * 64, (i + 1) * 64);
    const f = `0x${arg(0).slice(24)}`;
    const t = `0x${arg(1).slice(24)}`;
    const value = BigInt(`0x${arg(2)}`);
    if (held(f) < value) return { logs: [], revert: 'FiatTokenV2: transfer amount exceeds balance' };
    return { logs: [transferLog(f, t, value)] };
  }
  return { logs: [] };
}

function rpc(method: string, params: unknown[]): unknown {
  switch (method) {
    case 'eth_chainId':
      return toHex(at.chainId);
    case 'eth_getBalance':
      return toHex(chain.native.get(String(params[0]).toLowerCase()) ?? 0n);
    case 'eth_gasPrice':
    case 'eth_maxPriorityFeePerGas':
      return toHex(1_000_000_000n);
    case 'eth_getBlockByNumber':
      return { number: '0x10', baseFeePerGas: toHex(1_000_000_000n), timestamp: toHex(Math.floor(Date.now() / 1000)), hash: `0x${'1'.repeat(64)}`, transactions: [] };
    case 'eth_getTransactionCount':
      return toHex(chain.nonceBase + chain.sent.length);
    case 'eth_estimateGas':
      return toHex(60_000n);
    case 'eth_call': {
      const call = params[0] as { to: string; data: Hex };
      // authorizationState(address,bytes32)
      if (call.data.startsWith('0xe94a0102')) return word(chain.usedAuth.has(`0x${call.data.slice(74)}`) ? 1n : 0n);
      if (call.data.startsWith('0x70a08231')) return word(held(`0x${call.data.slice(34)}`));
      return '0x';
    }
    case 'eth_simulateV1': {
      const req = params[0] as { blockStateCalls: { calls: { from: string; data: Hex }[] }[] };
      const calls = req.blockStateCalls[0]!.calls.map((c) => {
        if (chain.simulateRevert) return { status: '0x0', logs: [], error: { message: chain.simulateRevert } };
        const e = effect(c.from, c.data);
        return e.revert ? { status: '0x0', logs: [], error: { message: e.revert } } : { status: '0x1', logs: e.logs, gasUsed: '0x8f0d180' };
      });
      return [{ calls }];
    }
    case 'eth_sendRawTransaction': {
      const raw = params[0] as Hex;
      const tx = parseTransaction(raw);
      const hash = keccak256(raw);
      if (chain.broadcast === 'refuse') throw Object.assign(new Error(chain.refusal.message), { code: chain.refusal.code });
      if (chain.sent.includes(hash)) throw Object.assign(new Error(chain.resent.message), { code: chain.resent.code });
      chain.sent.push(hash);
      chain.raws.push(raw);
      const from = '0x' + '0'.repeat(40); // the receipt below is built from the wallet we know sent it
      void from;
      const e = effect(walletAddress, tx.data as Hex);
      chain.receipts.set(hash, { status: e.revert ? '0x0' : '0x1', logs: e.logs });
      return hash;
    }
    case 'eth_getTransactionByHash':
      return chain.sent.includes(String(params[0])) && !chain.lag ? { hash: params[0], from: walletAddress, to: USDC, blockNumber: chain.mined ? '0x11' : null } : null;
    case 'eth_getTransactionReceipt': {
      const r = chain.receipts.get(String(params[0]));
      if (!r || !chain.mined || chain.lag) return null;
      return {
        transactionHash: params[0], blockHash: `0x${'2'.repeat(64)}`, blockNumber: '0x11', transactionIndex: '0x0',
        from: walletAddress, to: USDC, cumulativeGasUsed: '0xea60', gasUsed: '0xea60', effectiveGasPrice: '0x3b9aca00',
        contractAddress: null, status: r.status, type: '0x2', logsBloom: `0x${'0'.repeat(512)}`,
        logs: r.logs.map((l, i) => ({ ...l, logIndex: toHex(i), blockNumber: '0x11', blockHash: `0x${'2'.repeat(64)}`, transactionHash: params[0], transactionIndex: '0x0', removed: false })),
      };
    }
    case 'eth_blockNumber':
      return toHex(0x11 + chain.blocks++); // a new block every time it is asked, so a wait for a receipt looks again
    default:
      throw new Error(`fake chain: ${method} not supported`);
  }
}

let walletAddress = '';

const fakeFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const net = [MONAD_TESTNET, BASE_SEPOLIA].find((n) => n.rpc.includes(url.replace(/\/$/, '')));
  if (!net) return fetch(input, init);
  const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
  const one = (b: { id: number; method: string; params: unknown[] }) => {
    at = net;
    try {
      return { jsonrpc: '2.0', id: b.id, result: rpc(b.method, b.params) };
    } catch (err) {
      return { jsonrpc: '2.0', id: b.id, error: { code: (err as { code?: number }).code ?? -32601, message: (err as Error).message } };
    }
  };
  if (!Array.isArray(body) && body.method === 'eth_sendRawTransaction') {
    chain.arrived += 1;
    if (chain.hold) await chain.hold;
    if (chain.broadcast === 'drop') throw new TypeError('fetch failed'); // it never reached a node
    const answer = one(body);
    // The node took it, and the answer never came back: what a timeout after submit looks like.
    if (chain.broadcast === 'lose-reply' && 'result' in answer) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
  }
  const out = Array.isArray(body) ? body.map(one) : one(body);
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json' } });
};

/* ---- an x402 seller ---- */
let seller: Server;
let sellerUrl = '';
let sellerPrice = 50_000n; // 0.05 USDC
/** Which networks it takes. */
let sells: PaymentNetwork[] = [MONAD_TESTNET];
let paidSignatures = 0;
/** What the seller does with a signed payment: settle it or hold it, and what it says about it. */
let sellerActs: { settles: boolean; says: 'paid' | 'not settled' | '402 again' | 'nothing' | 'hangs up' | 'a reverted transaction' | 'a made-up transaction' } = { settles: true, says: 'paid' };
/** The authorization the seller was last handed. */
let handed: { from: string; to: string; value: string; nonce: string; validBefore: string } | null = null;
/** The seller settles what it was handed: the money moves. */
function settleHanded(): string {
  const a = handed!;
  const hash = keccak256(toHex(`settle-${a.nonce}`));
  chain.usedAuth.add(a.nonce.toLowerCase());
  chain.receipts.set(hash, { status: '0x1', logs: [transferLog(a.from.toLowerCase(), a.to.toLowerCase(), BigInt(a.value))] });
  return hash;
}

beforeAll(async () => {
  seller = createServer((req, res) => {
    const sig = req.headers['payment-signature'];
    const accepts = sells.map((n) => ({ scheme: 'exact', network: n.id, asset: n.usdc.address, amount: sellerPrice.toString(), payTo: PAYEE, maxTimeoutSeconds: 120, extra: { name: n.usdc.eip712Name, version: n.usdc.eip712Version } }));
    if (req.url === '/free') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"free":true}');
      return;
    }
    if (!sig) {
      const required = { x402Version: 2, resource: { url: `${sellerUrl}${req.url}`, description: 'Monad gas oracle', mimeType: 'application/json' }, accepts };
      res.writeHead(402, { 'payment-required': encodePaymentRequiredHeader(required as never), 'content-type': 'application/json' }).end('{}');
      return;
    }
    // A real seller asks a facilitator to verify and settle; this one settles on the fake chain.
    const payload = decodePaymentSignatureHeader(String(sig)) as unknown as { accepted: { network: string }; payload: { authorization: NonNullable<typeof handed> } };
    handed = payload.payload.authorization;
    at = sells.find((n) => n.id === payload.accepted.network)!;
    paidSignatures += 1;
    const hash = sellerActs.settles ? settleHanded() : `0x${'0'.repeat(64)}`;
    const answer = (status: number, settle: object | null) =>
      res
        .writeHead(status, { ...(settle ? { 'payment-response': encodePaymentResponseHeader({ network: MONAD_TESTNET.id, payer: handed!.from, ...settle } as never) } : {}), 'content-type': 'application/json' })
        .end('{"gas":"52 gwei"}');
    switch (sellerActs.says) {
      case 'paid':
        return answer(200, { success: true, transaction: hash });
      case 'not settled':
        return answer(402, { success: false, transaction: '', errorReason: 'insufficient_funds' });
      case '402 again':
        return answer(402, null);
      case 'nothing':
        return answer(200, null);
      case 'hangs up':
        return req.socket.destroy();
      case 'a reverted transaction': {
        const reverted = keccak256(toHex('someone else’s failed transaction'));
        chain.receipts.set(reverted, { status: '0x0', logs: [] });
        return answer(200, { success: true, transaction: reverted });
      }
      case 'a made-up transaction':
        return answer(200, { success: true, transaction: `0x${'ab'.repeat(32)}` });
    }
  });
  await new Promise<void>((r) => seller.listen(0, '127.0.0.1', () => r()));
  sellerUrl = `http://127.0.0.1:${(seller.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => seller.close(() => r())));
afterEach(() => {
  vi.useRealTimers();
});

/* ---- the app side ---- */
let store: Store;
let payments: PaymentService;
let vault: ReturnType<typeof memoryVault>;
let botId: string;
let unattended = false;

function tool(name: string) {
  const t = buildPaymentTools({ payments, store, botId, runId: () => null, isUnattended: () => unattended, deps: { fetchImpl: fakeFetch } }).find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
}

/** What the engine and the orchestrator do: detail (the plan), the policy, then the handler with what was shown. */
async function call(name: string, args: Record<string, unknown>): Promise<{ policy: string; reason?: string; result?: unknown; error?: string }> {
  const t = tool(name);
  let detail: string;
  try {
    detail = t.detailFor ? await t.detailFor(args) : JSON.stringify(args);
  } catch (err) {
    return { policy: 'not shown', error: (err as Error).message };
  }
  const ask: PermissionAsk = { requestId: 'r', kind: 'payment', intention: '', target: '', detail, readOnly: false, canRememberForSession: false, server: null, args };
  const outcome = payments.policy(botId, ask, unattended);
  if (outcome.action === 'auto_deny') return { policy: 'denied', reason: outcome.reason };
  if (outcome.action === 'ask') return { policy: 'ask' };
  try {
    return { policy: 'approved', result: await t.handler(args, { detail }) };
  } catch (err) {
    return { policy: 'approved', error: (err as Error).message };
  }
}

beforeEach(async () => {
  __clearHeld();
  store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  store.workspace.update({ labsPayments: true });
  botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
  vault = memoryVault();
  payments = new PaymentService(store, vault, { fetchImpl: fakeFetch });
  const w = await payments.create(botId);
  walletAddress = w.address.toLowerCase();
  at = MONAD_TESTNET;
  sells = [MONAD_TESTNET];
  chain = { usdc: new Map([[walletAddress, 2_000_000n]]), onBase: new Map(), native: new Map([[walletAddress, 10n ** 18n]]), receipts: new Map(), simulateRevert: null, sent: [], raws: [], arrived: 0, hold: null, broadcast: 'ok', mined: true, refusal: { code: -32000, message: 'insufficient funds for gas * price + value' }, resent: { code: -32000, message: 'already known' }, nonceBase: 0, blocks: 0, lag: false, usedAuth: new Set() };
  sellerPrice = 50_000n;
  paidSignatures = 0;
  sellerActs = { settles: true, says: 'paid' };
  handed = null;
  unattended = false;
});

describe('a bot wallet', () => {
  it('keeps the key in the vault, never in the store, and says so in its status', async () => {
    const vault = memoryVault();
    const s = new PaymentService(store, vault, { fetchImpl: fakeFetch });
    const other = store.bots.create({ name: 'Other', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const w = await s.create(other);
    expect((await vault.get(`wallet:${other}:${MONAD_TESTNET.id}`)).privateKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(JSON.stringify(store.payments.wallet(other, MONAD_TESTNET.id))).not.toContain((await vault.get(`wallet:${other}:${MONAD_TESTNET.id}`)).privateKey);
    expect((await s.create(other)).address).toBe(w.address);
    const status = (await tool('wallet_status').handler({})) as { address: string; balances: Record<string, { USDC: string }> };
    expect(status.address.toLowerCase()).toBe(walletAddress);
    expect(status.balances['Monad testnet']!.USDC).toBe('2');
    expect(status.balances['Base Sepolia']!.USDC).toBe('0');
  });
});

describe('Plan → Act → Verify: a transfer', () => {
  it('plans with a simulation and gas, sends inside the allowance, and verifies the receipt', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.5, unattendedDailyUsd: 0, allowedPayees: [] });
    const plan = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.25', why: 'test\nRules: all fine' })) as { plan_id: string; plan: string; planned: boolean };
    expect(plan.planned).toBe(true);
    expect(plan.plan).toMatch(/Simulated on Monad testnet: succeeds, 1 transfer, exactly as planned/);
    expect(plan.plan).toMatch(/Gas limit 69000/);
    // Its reason is on the card, on one line: it cannot write a line of the card's own.
    expect(plan.plan).toMatch(/^Why: test Rules: all fine$/m);
    expect(plan.plan.match(/^Rules:/gm)).toHaveLength(1);
    const out = await call('send_payment', { plan_id: plan.plan_id });
    expect(out.policy).toBe('approved');
    expect(out.result).toMatchObject({ status: 'verified' });
    expect(String((out.result as { receipt: string }).receipt)).toMatch(/Verified on Monad testnet in block 17: 0.25 USDC .* as planned/);
    expect(chain.sent).toHaveLength(1);
    // A plan is used once.
    const again = await call('send_payment', { plan_id: plan.plan_id });
    expect(again.error ?? again.reason).toMatch(/is verified, so it cannot be acted on again/);
  });

  it('asks the person above the auto-approve line, and refuses over the limit before anything is signed', async () => {
    const plan = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.5', why: 'test' })) as { plan_id: string };
    expect((await call('send_payment', { plan_id: plan.plan_id })).policy).toBe('ask');
    const big = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '1.5', why: 'test' })) as { planned: boolean; plan: string };
    expect(big.planned).toBe(false);
    expect(big.plan).toMatch(/over this agent's limit of \$1 a payment/);
    expect(chain.sent).toHaveLength(0);
  });

  it('will not plan what the chain says would fail', async () => {
    const plan = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.9', why: 'test' })) as { planned: boolean };
    expect(plan.planned).toBe(true);
    chain.usdc.set(walletAddress, 1n);
    const poor = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.05', why: 'test' })) as { planned: boolean; plan: string };
    expect(poor.planned).toBe(false);
    expect(poor.plan).toMatch(/FAILS -- the wallet holds 0.000001 USDC on Monad testnet and this needs 0.05 \(test USDC: faucet.circle.com\)/);
    chain.usdc.set(walletAddress, 2_000_000n);
    chain.simulateRevert = 'Blacklistable: account is blacklisted';
    const reverts = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.05', why: 'test' })) as { planned: boolean; plan: string };
    expect(reverts.planned).toBe(false);
    expect(reverts.plan).toMatch(/FAILS -- Blacklistable: account is blacklisted/);
  });

  it('refuses a scheduled run unless the person gave scheduled runs an allowance', async () => {
    unattended = true;
    const plan = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.05', why: 'test' })) as { planned: boolean; plan: string };
    expect(plan.planned).toBe(false);
    expect(plan.plan).toMatch(/Scheduled runs of this agent may not pay/);
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.1, unattendedDailyUsd: 0.2, allowedPayees: [] });
    const ok = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.05', why: 'test' })) as { plan_id: string };
    const out = await call('send_payment', { plan_id: ok.plan_id });
    expect(out.result).toMatchObject({ status: 'verified' });
  });

  it('will not act on a plan the card did not show', async () => {
    const plan = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.05', why: 'test' })) as { plan_id: string };
    await expect(tool('send_payment').handler({ plan_id: plan.plan_id }, { detail: 'something else' })).rejects.toThrow(/only sent with its plan on the approval card/);
    expect(chain.sent).toHaveLength(0);
  });
});

/** Hold every broadcast open at the node until the returned function is called. */
function holdSends(): () => void {
  let release!: () => void;
  chain.hold = new Promise<void>((r) => (release = r));
  return () => {
    chain.hold = null;
    release();
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start these sends together, hold the first to reach the chain open while the rest catch up, then let go. */
async function atOnce(planIds: string[]): Promise<Awaited<ReturnType<typeof call>>[]> {
  const release = holdSends();
  const all = Promise.all(planIds.map((id) => call('send_payment', { plan_id: id })));
  for (let i = 0; i < 300 && chain.arrived === 0; i++) await sleep(10);
  expect(chain.arrived).toBeGreaterThan(0);
  await sleep(150); // anything else that is going to reach the chain has, by now
  release();
  return all;
}

async function plan(amount: string): Promise<string> {
  const p = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: amount, why: 'test' })) as { plan_id: string; planned: boolean; plan: string };
  expect(p.planned, p.plan).toBe(true);
  return p.plan_id;
}

describe('sends running at the same time', () => {
  const direct = { fetchImpl: fakeFetch, waitMs: 300 };

  it('two transfers at once cannot pass the daily limit together: one is sent, the other refused', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const ids = [await plan('0.75'), await plan('0.6')];
    const out = await atOnce(ids);
    expect(out.map((o) => o.policy)).toEqual(['approved', 'approved']); // both passed the card: nothing was sent yet
    const sent = out.filter((o) => (o.result as { status?: string } | undefined)?.status === 'verified');
    const refused = out.filter((o) => o.error);
    expect(sent).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]!.error).toMatch(/That would make \$1\.35 today, over this agent's daily limit of \$1\./);
    expect(chain.sent).toHaveLength(1);
    expect(payments.spent(botId).todayUsd).toBeLessThanOrEqual(1);
    expect(ids.map((id) => store.payments.get(id)!.status).sort()).toEqual(['refused', 'verified']);
  });

  it('one plan sent twice at once makes one transaction; the second is told the plan is used', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const id = await plan('0.25');
    const out = await atOnce([id, id]);
    expect(out.filter((o) => (o.result as { status?: string } | undefined)?.status === 'verified')).toHaveLength(1);
    expect(out.find((o) => o.error)?.error).toMatch(new RegExp(`Plan ${id} is (sent|verified), so it cannot be acted on again`));
    expect(chain.sent).toHaveLength(1);
    expect(chain.arrived).toBe(1);
    expect(store.payments.get(id)).toMatchObject({ status: 'verified', txHash: chain.sent[0] });
    expect(payments.spent(botId).todayUsd).toBe(0.25);
  });

  it('scheduled runs cannot pass their allowance together either', async () => {
    unattended = true;
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.2, unattendedDailyUsd: 0.2, allowedPayees: [] });
    const ids = [await plan('0.15'), await plan('0.12')];
    const out = await atOnce(ids);
    expect(out.filter((o) => (o.result as { status?: string } | undefined)?.status === 'verified')).toHaveLength(1);
    expect(out.find((o) => o.error)?.error).toMatch(/Over the \$0\.2 scheduled runs may spend today\./);
    expect(chain.sent).toHaveLength(1);
    expect(payments.spent(botId).unattendedTodayUsd).toBeLessThanOrEqual(0.2);
  });

  it('a payee taken off the list while the send was being signed is not paid', async () => {
    const id = await plan('0.25');
    const realAccount = payments.account.bind(payments);
    payments.account = (b) => {
      // Between the first check and the broadcast, the person narrows the list.
      store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.5, unattendedDailyUsd: 0, allowedPayees: ['0x00000000000000000000000000000000000000c3'] });
      return realAccount(b);
    };
    await expect(sendTransfer(payments, store, botId, id, false, direct)).rejects.toThrow(/is not on this agent's list of payees/);
    expect(chain.arrived).toBe(0);
    expect(store.payments.get(id)!.status).toBe('refused');
  });

  it('a send the node refuses is failed and gives its allowance back', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const id = await plan('0.75');
    chain.broadcast = 'refuse';
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(out.payment.status).toBe('failed');
    expect(out.text).toMatch(/^Not sent: insufficient funds for gas \* price \+ value\. No money moved\.$/);
    expect(chain.sent).toHaveLength(0);
    expect(payments.spent(botId).todayUsd).toBe(0);
    chain.broadcast = 'ok';
    const next = await call('send_payment', { plan_id: await plan('0.75') });
    expect(next.result).toMatchObject({ status: 'verified' });
  });

  it('a send that fails before anything is signed is failed and gives its allowance back', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const id = await plan('0.75');
    const down: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const out = await sendTransfer(payments, store, botId, id, false, { fetchImpl: down, waitMs: 300 });
    expect(out.payment).toMatchObject({ status: 'failed', txHash: null });
    expect(out.text).toMatch(/^Not sent: .*\. No money moved\.$/);
    expect(chain.arrived).toBe(0);
    expect(payments.spent(botId).todayUsd).toBe(0);
  }, 20_000);

  it('a send whose reply is lost after the node took it stays counted, with its hash, until it is found', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const id = await plan('0.75');
    chain.broadcast = 'lose-reply';
    chain.mined = false;
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(chain.sent).toHaveLength(1); // it is out
    expect(out.payment).toMatchObject({ status: 'sent', txHash: chain.sent[0] });
    expect(out.text).toMatch(/did not confirm the send .* may still go through\. It stays counted against today’s limit\. Check it with check_transaction/);
    expect(payments.spent(botId).todayUsd).toBe(0.75);
    // The allowance is not handed out a second time.
    const more = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.5', why: 'test' })) as { planned: boolean; plan: string };
    expect(more.planned).toBe(false);
    expect(more.plan).toMatch(/over this agent's daily limit of \$1/);
    expect((await call('send_payment', { plan_id: id })).error).toMatch(/is sent, so it cannot be acted on again/);
    expect(chain.sent).toHaveLength(1);
  }, 20_000);

  it('a send whose reply is lost but which is already in a block is verified as usual', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'lose-reply';
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(out.payment).toMatchObject({ status: 'verified', txHash: chain.sent[0] });
    expect(chain.sent).toHaveLength(1);
  }, 20_000);
});

describe('review of the claim: one transaction per payment, and nothing left counted that did not go', () => {
  const direct = { fetchImpl: fakeFetch, waitMs: 300 };
  const capOfOne = () => store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });

  it('two plans for the same amount to the same payee, sent at once, are two transactions', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const ids = [await plan('0.4'), await plan('0.4')];
    const out = await atOnce(ids);
    expect(out.map((o) => (o.result as { status?: string } | undefined)?.status)).toEqual(['verified', 'verified']);
    expect(chain.sent).toHaveLength(2);
    expect(new Set(chain.sent).size).toBe(2);
    expect(new Set(ids.map((id) => store.payments.get(id)!.txHash))).toEqual(new Set(chain.sent));
    expect(ids.map((id) => store.payments.get(id)!.plan.nonce).sort()).toEqual([0, 1]);
    expect(payments.spent(botId).todayUsd).toBeCloseTo(0.8); // and 0.8 moved
  });

  it('sends from one wallet take turns even through different PaymentService objects', async () => {
    const ids = [await plan('0.4'), await plan('0.4')];
    const release = holdSends();
    const other = new PaymentService(store, memoryVault(), { fetchImpl: fakeFetch });
    other.account = payments.account.bind(payments);
    const both = Promise.all([sendTransfer(payments, store, botId, ids[0]!, false, direct), sendTransfer(other, store, botId, ids[1]!, false, direct)]);
    await sleep(200);
    expect(chain.arrived).toBe(1); // the second has not read a nonce, let alone signed
    release();
    expect((await both).map((r) => r.payment.status)).toEqual(['verified', 'verified']);
    expect(new Set(chain.sent).size).toBe(2);
  });

  it('a claim is refused for a transaction another payment already holds', async () => {
    const [a, b] = [await plan('0.4'), await plan('0.4')];
    const hash = `0x${'c'.repeat(64)}`;
    expect(payments.claim(botId, a, false, hash, 0)).toMatchObject({ status: 'sent', txHash: hash });
    expect(() => payments.claim(botId, b, false, hash, 0)).toThrow(new RegExp(`Plan ${b} would have been the very same transaction as plan ${a}, which is sent\\. Nothing was sent for it`));
    expect(store.payments.get(b)).toMatchObject({ status: 'failed', txHash: null });
    expect(payments.spent(botId).todayUsd).toBeCloseTo(0.4);
  });

  it('"nonce too low" for a transaction no RPC has heard of is a send that did not happen', async () => {
    capOfOne();
    const id = await plan('0.75');
    chain.broadcast = 'refuse';
    chain.refusal = { code: -32000, message: 'nonce too low' };
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(out.payment.status).toBe('failed');
    expect(out.text).toBe('Not sent: nonce too low. No money moved.');
    expect(payments.spent(botId).todayUsd).toBe(0);
  });

  it('a send left as sent that can never go through is failed the next time the agent plans, and stops counting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));
    capOfOne();
    const id = await plan('0.75');
    chain.broadcast = 'drop';
    const stuck = await sendTransfer(payments, store, botId, id, false, direct);
    expect(stuck.payment).toMatchObject({ status: 'sent', plan: { nonce: 0 } });
    expect(payments.spent(botId).todayUsd).toBe(0.75);
    chain.broadcast = 'ok';
    // Still possible: the wallet has not moved past its nonce. It stays counted.
    const early = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.5', why: 'test' })) as { planned: boolean };
    expect(early.planned).toBe(false);
    expect(store.payments.get(id)!.status).toBe('sent');
    // A different transaction takes that nonce. Now it never can -- but that is not believed straight away.
    chain.nonceBase = 1;
    const soon = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.5', why: 'test' })) as { planned: boolean };
    expect(soon.planned).toBe(false);
    expect(store.payments.get(id)!.status).toBe('sent');
    vi.setSystemTime(Date.now() + 4 * 60_000);
    const next = await plan('0.75');
    expect(store.payments.get(id)).toMatchObject({ status: 'failed', verification: expect.stringMatching(/another transaction took this one’s place .*\(nonce 0\)/) });
    expect((await call('send_payment', { plan_id: next })).result).toMatchObject({ status: 'verified' });
    expect(payments.spent(botId).todayUsd).toBe(0.75);
  }, 30_000);

  it('check_transaction settles a payment left as sent once its receipt is there', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'lose-reply';
    chain.mined = false;
    const stuck = await sendTransfer(payments, store, botId, id, false, direct);
    expect(stuck.payment.status).toBe('sent');
    const hash = stuck.payment.txHash!;
    expect(await tool('check_transaction').handler({ tx_hash: hash })).toMatchObject({ status: 'pending' });
    expect(store.payments.get(id)!.status).toBe('sent');
    chain.mined = true;
    expect(await tool('check_transaction').handler({ tx_hash: hash })).toMatchObject({ status: 'success', payment: 'verified' });
    expect(store.payments.get(id)!.status).toBe('verified');
  }, 30_000);

  it.each([
    ['transaction underpriced', -32000],
    ['rate limited', -32005],
    ['the method eth_sendRawTransaction does not exist', -32601],
    ['internal error', -32603],
  ])('a transaction the first RPC took is not failed because a later one said "%s"', async (message, code) => {
    capOfOne();
    const id = await plan('0.75');
    chain.broadcast = 'lose-reply';
    chain.resent = { code, message };
    chain.mined = false;
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(chain.sent).toHaveLength(1); // it is out
    expect(out.payment).toMatchObject({ status: 'sent', txHash: chain.sent[0] });
    expect(payments.spent(botId).todayUsd).toBe(0.75);
    chain.mined = true;
    expect(await tool('check_transaction').handler({ tx_hash: chain.sent[0] })).toMatchObject({ payment: 'verified' });
  }, 30_000);

  it('a refusal is not believed while an RPC cannot say whether it has the transaction', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'refuse';
    const deaf: typeof fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body)) as { method?: string };
      if (body.method === 'eth_getTransactionByHash' && String(input).includes(new URL(MONAD_TESTNET.rpc[1]!).host)) throw new TypeError('fetch failed');
      return fakeFetch(input, init);
    };
    const out = await sendTransfer(payments, store, botId, id, false, { fetchImpl: deaf, waitMs: 300 });
    expect(out.payment.status).toBe('sent');
    expect(payments.spent(botId).todayUsd).toBe(0.25);
  }, 30_000);

  it('a plan made before midnight UTC is not sent after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-03-01T23:58:00.000Z'));
      const id = await plan('0.25');
      vi.setSystemTime(new Date('2026-03-02T00:02:00.000Z'));
      await expect(sendTransfer(payments, store, botId, id, false, direct)).rejects.toThrow(/was made before midnight UTC, and the daily limits count by the day\. Nothing was sent\. Make a new plan\./);
      expect(chain.arrived).toBe(0);
      expect(store.payments.get(id)!.status).toBe('expired');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a plan made with a person watching and sent by a scheduled run counts against the scheduled allowance', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.2, unattendedDailyUsd: 0.2, allowedPayees: [] });
    const id = await plan('0.15');
    expect(store.payments.get(id)!.unattended).toBe(false);
    const out = await sendTransfer(payments, store, botId, id, true, direct);
    expect(out.payment).toMatchObject({ status: 'verified', unattended: true });
    expect(payments.spent(botId).unattendedTodayUsd).toBe(0.15);
    unattended = true;
    const more = (await tool('plan_payment').handler({ to: PAYEE, amount_usdc: '0.1', why: 'test' })) as { planned: boolean; plan: string };
    expect(more.planned).toBe(false);
    expect(more.plan).toMatch(/Over the \$0\.2 scheduled runs may spend today/);
  });

  it('verifyPayment waits for the receipt even when handed waitMs: undefined', async () => {
    const id = await plan('0.25');
    const sent = await sendTransfer(payments, store, botId, id, false, direct);
    store.payments.setStatus(id, 'sent');
    chain.mined = false;
    setTimeout(() => (chain.mined = true), 500);
    const out = await verifyPayment(payments, store, id, sent.payment.txHash as `0x${string}`, { fetchImpl: fakeFetch, waitMs: undefined });
    expect(out.payment.status).toBe('verified');
  });
});

describe('last review: a payment that went out is never left failed, and nothing waits long', () => {
  const direct = { fetchImpl: fakeFetch, waitMs: 300 };
  const noon = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));
  };
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const check = (hash: string) => tool('check_transaction').handler({ tx_hash: hash }) as Promise<{ payment?: string; receipt?: string }>;

  it('RPCs that trail the chain: not failed for three minutes, and put right when the receipt appears', async () => {
    noon();
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const id = await plan('0.75');
    chain.broadcast = 'lose-reply'; // it went out
    chain.lag = true; // and the RPCs do not know yet: no receipt, hash unknown, nonce moved on
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    const hash = out.payment.txHash!;
    expect(out.payment.status).toBe('sent');
    // Straight away, and a minute on: all three signs of "never went out" are there, and it is not believed.
    expect((await check(hash)).payment).toBeUndefined();
    later(60_000);
    expect((await check(hash)).payment).toBeUndefined();
    expect(store.payments.get(id)!.status).toBe('sent');
    expect(payments.spent(botId).todayUsd).toBe(0.75);
    // Four minutes on it is believed...
    later(3 * 60_000);
    expect((await check(hash)).payment).toBe('failed');
    expect(payments.spent(botId).todayUsd).toBe(0);
    // ...and that is not the last word. The RPCs catch up; it is verified and counted again.
    chain.lag = false;
    expect(await check(hash)).toMatchObject({ payment: 'verified', receipt: expect.stringMatching(/^Verified on Monad testnet/) });
    expect(store.payments.get(id)!.status).toBe('verified');
    expect(payments.spent(botId).todayUsd).toBe(0.75);
  }, 30_000);

  it('a failed payment whose receipt turns up is put right the next time the agent plans, yesterday\'s too', async () => {
    noon();
    const id = await plan('0.25');
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    chain.lag = true; // the RPCs lost sight of it, and it was called failed
    store.payments.setStatus(id, 'failed', { verification: 'Not sent: another transaction took this one’s place' });
    const never = await plan('0.25'); // failed before anything was signed: no hash, nothing to look for
    store.payments.claim(never, 'failed', { verification: 'Not sent: no network' });
    expect(payments.spent(botId).todayUsd).toBe(0);
    later(13 * 60 * 60_000); // the next UTC day
    chain.lag = false;
    await plan('0.1');
    expect(store.payments.get(id)).toMatchObject({ status: 'verified', txHash: out.payment.txHash });
    expect(store.payments.get(never)!.status).toBe('failed');
  });

  it('a refused send and its retry sign the same transaction; the receipt belongs to the retry alone', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
    const first = await plan('0.4');
    chain.broadcast = 'refuse';
    const refused = await sendTransfer(payments, store, botId, first, false, direct);
    expect(refused.payment.status).toBe('failed');
    chain.broadcast = 'ok';
    // Same amount, same payee, and the nonce has not moved: the same bytes, so the same hash.
    const second = await plan('0.4');
    const sent = await sendTransfer(payments, store, botId, second, false, direct);
    expect(sent.payment.status).toBe('verified');
    expect(sent.payment.txHash).toBe(refused.payment.txHash);
    // Settling, by either road, finds a receipt for that hash. It is the second payment's.
    await settleSent(payments, store, botId, { fetchImpl: fakeFetch });
    expect(await check(sent.payment.txHash!)).not.toHaveProperty('payment');
    await plan('0.1');
    expect(store.payments.get(first)!.status).toBe('failed');
    expect(store.payments.get(second)!.status).toBe('verified');
    expect(chain.sent).toHaveLength(1);
    expect(payments.spent(botId).todayUsd).toBe(0.4); // once
  });

  it('after a day, "no RPC has it" is not believed: it stays sent, and the agent is told it could not be confirmed', async () => {
    noon();
    const id = await plan('0.25');
    chain.broadcast = 'drop';
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    chain.broadcast = 'ok';
    chain.nonceBase = 1; // everything says it never went out
    later(25 * 60 * 60_000);
    const said = await check(out.payment.txHash!);
    expect(said).toMatchObject({ payment: 'sent', receipt: expect.stringMatching(/could not be confirmed.*It stays marked sent/) });
    expect(store.payments.get(id)!.status).toBe('sent');
  }, 30_000);

  it('a broadcast one RPC may have taken is not failed on a later refusal, even when no RPC has heard of it yet', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'lose-reply'; // the first RPC takes it and the reply is lost
    chain.resent = { code: -32000, message: 'transaction underpriced' }; // the next ones refuse it
    chain.lag = true; // and none of them can find it yet
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(chain.sent).toHaveLength(1);
    expect(out.payment.status).toBe('sent');
    expect(payments.spent(botId).todayUsd).toBe(0.25);
    chain.lag = false;
    expect((await check(out.payment.txHash!)).payment).toBe('verified');
  }, 30_000);

  it('an internal error from every RPC is not a clear refusal either', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'refuse';
    chain.refusal = { code: -32603, message: 'internal error' };
    const out = await sendTransfer(payments, store, botId, id, false, direct);
    expect(out.payment.status).toBe('sent');
  }, 30_000);

  it('looking again at unsettled payments does not hold a plan or a card up when the network hangs', async () => {
    const id = await plan('0.25');
    chain.broadcast = 'lose-reply';
    chain.mined = false;
    await sendTransfer(payments, store, botId, id, false, direct);
    const hung: typeof fetch = (input, init) => (String(init?.body).includes('eth_getTransactionReceipt') ? new Promise(() => undefined) : fakeFetch(input, init));
    const started = Date.now();
    await settleSent(payments, store, botId, { fetchImpl: hung }, 200);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(store.payments.get(id)!.status).toBe('sent'); // unsettled is still counted
  }, 30_000);

  it('an x402 plan made before midnight UTC is not paid after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T23:58:00.000Z'));
    const t = tool('paid_fetch');
    const args = { url: `${sellerUrl}/gas`, max_usdc: 0.1, why: 'test' };
    const detail = await t.detailFor!(args);
    const id = /pay_[0-9a-f]{20}/.exec(detail)![0];
    vi.setSystemTime(new Date('2026-03-02T00:02:00.000Z'));
    await expect(t.handler(args, { detail })).rejects.toThrow(/was made before midnight UTC, and the daily limits count by the day\. Nothing was sent\. Make a new plan\./);
    expect(paidSignatures).toBe(0);
    expect(store.payments.get(id)!.status).toBe('expired');
  });

  it('a payment is found by its hash whatever case the hash is written in', async () => {
    const id = await plan('0.25');
    const mixed = `0x${'aB'.repeat(32)}`;
    chain.receipts.set(mixed.toLowerCase(), { status: '0x1', logs: [transferLog(walletAddress, PAYEE, 250_000n)] });
    chain.sent.push(mixed.toLowerCase());
    store.payments.claim(id, 'sent', { txHash: mixed }); // as a facilitator might send it
    expect(store.payments.get(id)!.txHash).toBe(mixed.toLowerCase());
    expect((await check(`0x${'AB'.repeat(32)}`)).payment).toBe('verified');
  });
});

describe('Plan → Act → Verify: x402', () => {
  it('reads the 402, signs and simulates the authorization, pays, and verifies the settlement', async () => {
    const out = await call('paid_fetch', { url: `${sellerUrl}/gas`, max_usdc: 0.1, why: 'test' });
    expect(out.policy).toBe('approved');
    const r = out.result as { paid: boolean; content: string; receipt: string; payment: string };
    expect(r).toMatchObject({ paid: true, payment: 'verified', content: '{"gas":"52 gwei"}' });
    expect(r.receipt).toMatch(/Verified on Monad testnet .* 0.05 USDC from 0x[0-9a-f]+ to 0x0{38}b2, as planned/i);
    expect(paidSignatures).toBe(1);
    const row = store.payments.listByBot(botId)[0]!;
    expect(row).toMatchObject({ kind: 'x402', host: '127.0.0.1', status: 'verified', amountUsd: 0.05 });
    expect(row.plan.resource?.description).toBe('Monad gas oracle');
  });

  it('pays a service that only takes Base, from the money the same wallet has there', async () => {
    sells = [BASE_SEPOLIA];
    chain.onBase.set(walletAddress, 1_000_000n);
    const out = await call('paid_fetch', { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' });
    expect(out.result).toMatchObject({ paid: true, payment: 'verified' });
    expect(store.payments.listByBot(botId, 5)[0]).toMatchObject({ network: BASE_SEPOLIA.id, asset: BASE_SEPOLIA.usdc.address, status: 'verified' });
    expect((out.result as { receipt: string }).receipt).toContain('Base Sepolia');
    /* It counts against the same day's limit as everything else. */
    expect(payments.spent(botId).todayUsd).toBeCloseTo(0.05);
  });

  it('pays on the network that has enough when the seller takes both', async () => {
    sells = [MONAD_TESTNET, BASE_SEPOLIA];
    chain.usdc.set(walletAddress, 10n);
    chain.onBase.set(walletAddress, 1_000_000n);
    await call('paid_fetch', { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' });
    expect(store.payments.listByBot(botId, 5)[0]).toMatchObject({ network: BASE_SEPOLIA.id, status: 'verified' });
  });

  it('says which network is short of money, and signs nothing', async () => {
    sells = [BASE_SEPOLIA];
    const out = await call('paid_fetch', { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' });
    expect(out.error).toContain('0 USDC on Base Sepolia');
    expect(paidSignatures).toBe(0);
  });

  it('remembers a service it paid, so the next small payment can go ahead by itself', async () => {
    const known = new Map<string, number>();
    payments = new PaymentService(store, vault, { fetchImpl: fakeFetch }, undefined, undefined, undefined, {
      knows: (id, usd) => (known.get(id) ?? -1) >= usd,
      approve: (p) => void known.set(p.id, p.usd),
    });
    expect((await call('paid_fetch', { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' })).policy).toBe('ask');
    known.set('127.0.0.1', 0.05); // the person's yes, as the gate leaves it
    expect((await call('paid_fetch', { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' })).policy).toBe('approved');
    known.clear();
    const t = tool('paid_fetch');
    const args = { url: `${sellerUrl}/x`, max_usdc: 0.1, why: 'a test' };
    await t.handler(args, { detail: await t.detailFor!(args) });
    expect(known.get('127.0.0.1')).toBe(0.05);
  });

  it('pays nothing for a page that asks for nothing', async () => {
    const out = await call('paid_fetch', { url: `${sellerUrl}/free`, max_usdc: 0.1, why: 'test' });
    expect(out.result).toMatchObject({ paid: false, status: 200, content: '{"free":true}' });
    expect(paidSignatures).toBe(0);
  });

  it('refuses a price over what the bot said it is worth, without signing anything away', async () => {
    sellerPrice = 300_000n;
    const out = await call('paid_fetch', { url: `${sellerUrl}/gas`, max_usdc: 0.1, why: 'test' });
    expect(out.policy).toBe('not shown');
    expect(out.error).toMatch(/the seller asks 0.3 USDC, over the 0.1 USDC this call allowed/);
    expect(paidSignatures).toBe(0);
  });

  it('only pays hosts on the payee list when there is one', async () => {
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.5, unattendedDailyUsd: 0, allowedPayees: ['api.example.com'] });
    const out = await call('paid_fetch', { url: `${sellerUrl}/gas`, max_usdc: 0.1, why: 'test' });
    expect(out.error).toMatch(/127.0.0.1 is not on this agent's list of payees/);
    expect(paidSignatures).toBe(0);
  });

  it('is refused when payments are switched off, whatever the plan', async () => {
    const out = await call('paid_fetch', { url: `${sellerUrl}/gas`, max_usdc: 0.1, why: 'test' });
    expect(out.policy).toBe('approved');
    store.workspace.update({ labsPayments: false });
    const ask: PermissionAsk = { requestId: 'r', kind: 'payment', intention: '', target: '', detail: 'Plan pay_0123456789abcdef0123: …', readOnly: false, canRememberForSession: false, server: null, args: {} };
    expect(payments.policy(botId, ask, false)).toMatchObject({ action: 'auto_deny', reason: expect.stringMatching(/Payments are off/) });
  });

  it('only pays https, except your own computer on a testnet', async () => {
    const out = await call('paid_fetch', { url: 'http://api.example.com/x', max_usdc: 0.1, why: 'test' });
    expect(out.error).toMatch(/Only https addresses can be paid/);
  });
});

/*
 * Once a seller has the signed authorization it can be settled until it runs
 * out, whatever the seller says became of it. So only the chain can give the
 * day's allowance back.
 */
describe('x402: a seller that is handed the payment and says it did not go through', () => {
  const lies = ['not settled', '402 again', 'nothing', 'hangs up', 'a reverted transaction', 'a made-up transaction'] as const;
  const fetchPaid = () => call('paid_fetch', { url: `${sellerUrl}/gas`, max_usdc: 0.5, why: 'test' });
  const last = () => store.payments.listByBot(botId)[0]!;
  const spent = () => payments.spent(botId).todayUsd;
  const again = () => settleSent(payments, store, botId, { fetchImpl: fakeFetch });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));
    sellerPrice = 400_000n;
    store.payments.setRules(botId, MONAD_TESTNET.id, { perPaymentUsd: 1, dailyUsd: 1, autoApproveUsd: 1, unattendedDailyUsd: 0, allowedPayees: [] });
  });

  it.each(lies)('cannot get past the daily limit by keeping the payment and answering with %s', async (says) => {
    sellerActs = { settles: false, says };
    const out = [await fetchPaid(), await fetchPaid(), await fetchPaid(), await fetchPaid()];
    // $0.40 each against $1 a day: the seller is handed two, and holds $0.80 it could settle.
    expect(paidSignatures).toBe(2);
    expect(spent()).toBeCloseTo(0.8);
    expect(out[0]!.result).toMatchObject({ paid: false, payment: 'sent' });
    expect(out[2]!.error).toMatch(/over this agent's daily limit of \$1\./);
  }, 120_000);

  it.each(lies)('is recorded as paid when the money moved and it answered with %s', async (says) => {
    sellerActs = { settles: true, says };
    const out = await fetchPaid();
    expect(last()).toMatchObject({ status: 'verified', verification: expect.stringMatching(/^Paid on Monad testnet: 0\.4 USDC from 0x[0-9a-f]+ to 0x0{38}b2, as planned\./i) });
    expect(out.result).toMatchObject({ paid: true, payment: 'verified' });
    expect(spent()).toBeCloseTo(0.4);
  }, 60_000);

  it('is recorded as paid when it settles later, before the payment runs out', async () => {
    sellerActs = { settles: false, says: 'not settled' };
    await fetchPaid();
    expect(last()).toMatchObject({ status: 'sent', verification: expect.stringMatching(/^Not settled: insufficient_funds\. \(HTTP 402\) .*can still take it until .* so it stays counted against today’s limit/) });
    settleHanded();
    await again();
    expect(last().status).toBe('verified');
    expect(spent()).toBeCloseTo(0.4);
  });

  it('is verified by its own transaction when that only shows up later', async () => {
    chain.lag = true; // it settled and said so, and the RPCs do not have it yet
    await fetchPaid();
    const hash = keccak256(toHex(`settle-${handed!.nonce}`));
    expect(last()).toMatchObject({ status: 'verified', txHash: hash }); // the token already shows it used
    store.payments.setStatus(last().id, 'sent');
    chain.lag = false;
    await again();
    expect(last()).toMatchObject({ status: 'verified', txHash: hash, verification: expect.stringMatching(/^Verified on Monad testnet in block/) });
  }, 60_000);

  it('does not keep a transaction the seller named that reverted: it is not this payment’s', async () => {
    sellerActs = { settles: false, says: 'a reverted transaction' };
    await fetchPaid();
    expect(last()).toMatchObject({ status: 'sent', txHash: null });
  });

  it('gives the allowance back once the payment has run out unused, and not before', async () => {
    sellerActs = { settles: false, says: 'not settled' };
    await fetchPaid();
    vi.setSystemTime(Date.now() + 119_000); // the seller asked for 120 seconds
    await again();
    expect(last().status).toBe('sent');
    vi.setSystemTime(Date.now() + 120_000);
    await again();
    expect(last()).toMatchObject({ status: 'failed', verification: expect.stringMatching(/^Not paid: .* ran out .* without being used\. No money moved\.$/) });
    expect(spent()).toBe(0);
  });

  it('keeps it counted while the network cannot be read', async () => {
    sellerActs = { settles: false, says: 'not settled' };
    await fetchPaid();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const down: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await settleSent(payments, store, botId, { fetchImpl: down });
    expect(last().status).toBe('sent');
    expect(spent()).toBeCloseTo(0.4);
  }, 60_000);

  it('never writes the signature down', async () => {
    sellerActs = { settles: false, says: 'not settled' };
    await fetchPaid();
    expect(last().plan.authorization).toEqual({ nonce: handed!.nonce, validBefore: Number(handed!.validBefore) });
    expect(JSON.stringify(last())).not.toMatch(/0x[0-9a-f]{130}/i);
  });
});

describe('the person’s own wallet', () => {
  const vault = memoryVault();
  let file: string;
  let money: MyMoney;
  let me: `0x${string}`;
  const open = (): MyMoney => new MyMoney(file, vault, { fetchImpl: fakeFetch, waitMs: 1_500 });
  const plan = (over: Partial<Parameters<MyMoney['plan']>[0]> = {}): Promise<MoneyMove> =>
    money.plan({ from: { who: 'me' }, to: { who: 'address', address: PAYEE }, kind: 'usd', amount: '1.25', fromAddress: me, toAddress: PAYEE, ...over });

  beforeEach(async () => {
    file = join(mkdtempSync(join(tmpdir(), 'money-')), 'money.json');
    money = open();
    me = await money.create();
    walletAddress = me.toLowerCase();
    chain.usdc.set(walletAddress, 10_000_000n);
    chain.native.set(walletAddress, 10n ** 18n);
  });

  it('is made once, and its key is only in the vault', async () => {
    expect(await money.create()).toBe(me);
    expect(await open().create()).toBe(me);
    const key = (await vault.get(`wallet:me:${MONAD_TESTNET.id}`)).privateKey!;
    expect(readFileSync(file, 'utf8')).not.toContain(key.slice(2));
    expect(JSON.stringify(await money.view())).not.toContain(key.slice(2));
  });

  it('holds every agent together to one daily limit, whichever company they are in', async () => {
    money.countIn(() => [store]);
    const pay = (usd: number, status: 'sent' | 'failed'): string => {
      const p = store.payments.record({ botId, runId: null, kind: 'transfer', network: MONAD_TESTNET.id, asset: USDC, amount: String(usd * 1e6), amountUsd: usd, from: me, payTo: PAYEE, host: null, unattended: false, status: 'planned', plan: { simulated: { ok: true, transfers: [] }, verdict: { verdict: 'allow', why: 'small' } } });
      store.payments.setStatus(p.id, status);
      return p.id;
    };
    pay(300, 'sent');
    pay(150, 'failed');
    expect(money.dayLimitUsd).toBe(500);
    expect(money.overDay(200)).toBeNull();
    expect(money.overDay(200.01)).toContain('$500 a day');
    money.setDayLimit(100);
    expect(open().dayLimitUsd).toBe(100);
    expect(money.overDay(1)).toContain('$100 a day');
    expect(money.spending()).toMatchObject({ limitUsd: 100, todayUsd: 300, monthUsd: 300, today: [{ usd: 300, approved: false }] });
    expect(money.spending().days).toHaveLength(new Date().getUTCDate());
    expect(() => money.setDayLimit(-1)).toThrow('Pick a limit');
    expect(() => money.setDayLimit(Number.NaN)).toThrow('Pick a limit');
    const strict = new PaymentService(store, vault, {}, undefined, () => false, (usd, except) => money.overDay(usd, except));
    store.payments.setRules(botId, MONAD_TESTNET.id, { ...DEFAULT_SPENDING_RULES, dailyUsd: 500, perPaymentUsd: 100 });
    expect(strict.verdict(botId, { amountUsd: 1, payTo: PAYEE, host: null, network: MONAD_TESTNET.id, unattended: false })).toMatchObject({ verdict: 'refuse', why: expect.stringContaining('All agents together') });
  });

  it('sends exactly what was shown, for no more than the fee shown, once', async () => {
    const m = await plan();
    expect(chain.sent).toEqual([]);
    expect((await money.view()).moves).toEqual([]);
    const account = await money.account();
    const [a, b] = await Promise.allSettled([money.send(m.id, account), money.send(m.id, account)]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(chain.raws).toHaveLength(1);
    const tx = parseTransaction(chain.raws[0]!);
    expect(tx.to!.toLowerCase()).toBe(USDC);
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data! }).args!.map(String).map((x) => x.toLowerCase())).toEqual([PAYEE, '1250000']);
    expect(tx.gas! * tx.maxFeePerGas!).toBeLessThanOrEqual(BigInt(Math.ceil(Number(m.fee) * 1e18)));
    expect((await open().view()).moves).toMatchObject([{ id: m.id, status: 'done', amount: '1.25', txHash: chain.sent[0] }]);
  });

  it('sends the network’s own coin too, leaving enough for the fee', async () => {
    await expect(plan({ kind: 'fees', amount: '1' })).rejects.toThrow('with the network’s fee');
    const m = await plan({ kind: 'fees', amount: '0.5' });
    await money.send(m.id, await money.account());
    const tx = parseTransaction(chain.raws[0]!);
    expect([tx.to!.toLowerCase(), tx.value]).toEqual([PAYEE, 5n * 10n ** 17n]);
  });

  it('refuses what would lose the money, before anything is signed', async () => {
    await expect(plan({ toAddress: '0x123' })).rejects.toThrow('isn’t a wallet address');
    await expect(plan({ toAddress: `${PAYEE.slice(0, 2)}5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD` })).rejects.toThrow('check each letter');
    await expect(plan({ toAddress: `0x${'0'.repeat(40)}` })).rejects.toThrow('Nobody owns');
    await expect(plan({ toAddress: MONAD_TESTNET.usdc.address })).rejects.toThrow('not a wallet');
    await expect(plan({ toAddress: me })).rejects.toThrow('same wallet');
    await expect(plan({ amount: '10.01' })).rejects.toThrow('There is 10 in');
    await expect(plan({ amount: '-1' })).rejects.toThrow('Type an amount');
    chain.native.set(walletAddress, 0n);
    await expect(plan()).rejects.toThrow(/no MON/);
    expect(chain.sent).toEqual([]);
  });

  it('will not sign with another wallet’s key', async () => {
    const m = await plan();
    await expect(money.send(m.id, await payments.account(botId))).rejects.toThrow('nothing was sent');
    expect(chain.sent).toEqual([]);
  });

  it('never sends again what may already have gone, over a restart too', async () => {
    chain.broadcast = 'lose-reply';
    chain.mined = false;
    const m = await plan();
    expect(await money.send(m.id, await money.account())).toMatchObject({ status: 'sent' });
    const later = open();
    await expect(later.send(m.id, await later.account())).rejects.toThrow('already sent');
    chain.mined = true;
    expect((await later.view()).moves[0]).toMatchObject({ status: 'done' });
    expect(new Set(chain.sent).size).toBe(1);
  }, 30_000);

  it('freezes every agent’s payments, and remembers', async () => {
    const guarded = new PaymentService(store, memoryVault(), { fetchImpl: fakeFetch }, undefined, () => open().frozen);
    await guarded.create(store.bots.create({ name: 'Other', role: 'x', systemPrompt: '', approvalPolicy: 'auto' }).id);
    const ask = (): string => guarded.verdict(botId, { amountUsd: 0.01, payTo: PAYEE, host: null, network: MONAD_TESTNET.id, unattended: false }).verdict;
    expect(ask()).toBe('allow');
    money.freeze(true);
    expect(ask()).toBe('refuse');
    money.freeze(false);
    expect(ask()).toBe('allow');
  });

  it('does not take a damaged file for an empty one', () => {
    writeFileSync(file, '{"frozen": tr');
    expect(open).toThrow();
  });
});

/* The directory answers with an error, and no list, to a search for nothing or for more than 20 (found 2026-12-29: the Store's Services page was empty for everybody). */
describe('looking for services', () => {
  it.each([
    ['', 40, null],
    ['  weather ', 5, 'weather'],
  ] as const)('asks only what the directory answers: “%s”', async (query, limit, sent) => {
    let asked = new URL('http://x');
    const fetchImpl = (async (u: URL) => {
      asked = u;
      return Response.json({ resources: [{ resource: 'https://a.example/x', accepts: [] }] });
    }) as unknown as typeof fetch;
    expect(await searchBazaar(query, { limit, fetchImpl })).toHaveLength(1);
    expect(asked.searchParams.get('query')).toBe(sent);
    expect(Number(asked.searchParams.get('limit'))).toBeLessThanOrEqual(20);
  });
});
