/**
 * Agent payments: the chains, the money, and the rules a payment is judged by.
 *
 * docs/specs/agent-payments.md is the reader's guide. Everything here is pure:
 * the daemon (packages/server/src/payments) does the signing, the simulating
 * and the chain reads, and asks `evaluateSpend` whether a payment may happen.
 */

import type { Id, IsoDate } from './domain.js';

/* ------------------------------------------------------------------ */
/* Networks                                                            */
/* ------------------------------------------------------------------ */

export interface PaymentNetwork {
  /** CAIP-2, as x402 v2 names networks: `eip155:10143`. */
  id: string;
  chainId: number;
  name: string;
  testnet: boolean;
  /** Public RPC endpoints, tried in order. The first must answer `eth_simulateV1`. */
  rpc: readonly string[];
  /** The native gas token. */
  native: { symbol: string; decimals: number };
  /** Circle's USDC on this chain: the asset bots pay in. */
  usdc: { address: `0x${string}`; decimals: number; eip712Name: string; eip712Version: string };
  explorer: string;
  /** Where a person gets testnet funds. */
  faucets?: readonly { label: string; url: string }[];
  /** The x402 facilitator that settles on this network. */
  facilitator: string;
}

/*
 * Monad. Checked live 2026-10-07: chain ids, that `testnet-rpc.monad.xyz`
 * answers `eth_simulateV1` (the other public testnet RPCs do not), that the
 * USDC contracts have code, and that Monad's facilitator lists `exact` and
 * `upto` on both. Circle publishes the USDC addresses; their EIP-712 domain is
 * name "USDC", version "2" (as @x402/evm ships it).
 */
export const MONAD_TESTNET: PaymentNetwork = {
  id: 'eip155:10143',
  chainId: 10143,
  name: 'Monad testnet',
  testnet: true,
  rpc: ['https://testnet-rpc.monad.xyz', 'https://rpc-testnet.monadinfra.com', 'https://rpc.ankr.com/monad_testnet'],
  native: { symbol: 'MON', decimals: 18 },
  usdc: { address: '0x534b2f3A21130d7a60830c2Df862319e593943A3', decimals: 6, eip712Name: 'USDC', eip712Version: '2' },
  explorer: 'https://testnet.monadvision.com',
  faucets: [
    { label: 'Monad faucet (MON for gas)', url: 'https://faucet.monad.xyz' },
    { label: 'Circle faucet (test USDC)', url: 'https://faucet.circle.com' },
  ],
  facilitator: 'https://x402-facilitator.molandak.org',
};

export const MONAD_MAINNET: PaymentNetwork = {
  id: 'eip155:143',
  chainId: 143,
  name: 'Monad',
  testnet: false,
  rpc: ['https://rpc.monad.xyz', 'https://rpc2.monad.xyz', 'https://rpc-mainnet.monadinfra.com'],
  native: { symbol: 'MON', decimals: 18 },
  usdc: { address: '0x754704Bc059F8C67012fEd69BC8A327a5aafb603', decimals: 6, eip712Name: 'USDC', eip712Version: '2' },
  explorer: 'https://monadvision.com',
  facilitator: 'https://x402-facilitator.molandak.org',
};

/*
 * Base, where most services that charge by the call want to be paid. Checked
 * live 2026-12-29: chain ids, that both RPCs answer `eth_simulateV1`, and that
 * each USDC's own DOMAIN_SEPARATOR is the one these names and versions make.
 * It is "USDC" on the test network and "USD Coin" on the real one.
 */
export const BASE_SEPOLIA: PaymentNetwork = {
  id: 'eip155:84532',
  chainId: 84532,
  name: 'Base Sepolia',
  testnet: true,
  rpc: ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'],
  native: { symbol: 'ETH', decimals: 18 },
  usdc: { address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', decimals: 6, eip712Name: 'USDC', eip712Version: '2' },
  explorer: 'https://sepolia.basescan.org',
  faucets: [{ label: 'Circle faucet (test USDC)', url: 'https://faucet.circle.com' }],
  facilitator: 'https://x402.org/facilitator',
};

export const BASE_MAINNET: PaymentNetwork = {
  id: 'eip155:8453',
  chainId: 8453,
  name: 'Base',
  testnet: false,
  rpc: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'],
  native: { symbol: 'ETH', decimals: 18 },
  usdc: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, eip712Name: 'USD Coin', eip712Version: '2' },
  explorer: 'https://basescan.org',
  facilitator: 'https://api.cdp.coinbase.com/platform/v2/x402',
};

/**
 * Mainnet is off. Real money waits until the testnet build has been used for
 * real and reviewed (docs/specs/agent-payments.md).
 */
export const PAYMENTS_MAINNET = false;

export const PAYMENT_NETWORKS: readonly PaymentNetwork[] = PAYMENTS_MAINNET ? [MONAD_TESTNET, BASE_SEPOLIA, MONAD_MAINNET, BASE_MAINNET] : [MONAD_TESTNET, BASE_SEPOLIA];

export function paymentNetwork(id: string): PaymentNetwork | undefined {
  return PAYMENT_NETWORKS.find((n) => n.id === id);
}

/** Where a wallet lives first. Monad (Brandon, 2026-12-25). Base is for the services that only take it. */
export const DEFAULT_PAYMENT_NETWORK = MONAD_TESTNET;

/** The network a payment was made on, whether or not it can be paid on today. */
export function networkOf(id: string): PaymentNetwork {
  return [MONAD_TESTNET, BASE_SEPOLIA, MONAD_MAINNET, BASE_MAINNET].find((n) => n.id === id) ?? DEFAULT_PAYMENT_NETWORK;
}

/** What people call it: "Base", test network or not. The screen says once that the money is test money. */
export const networkWord = (n: Pick<PaymentNetwork, 'name'>): string => n.name.replace(/ (testnet|Sepolia)$/, '');

/** Everywhere a wallet can pay, its own network first. Never test and real money together. */
export function networksWith(home: PaymentNetwork): PaymentNetwork[] {
  return [home, ...PAYMENT_NETWORKS.filter((n) => n.id !== home.id && n.testnet === home.testnet)];
}

/** What one wallet holds on one network. The address is the same on all of them. */
export interface NetworkBalance {
  network: PaymentNetwork;
  usdc: string | null;
  native: string | null;
  error?: string;
}

/** The dollars in a wallet, on every network together. Null: none of them could be read. */
export function dollarsIn(all: readonly NetworkBalance[]): number | null {
  const known = all.map((b) => (b.error || b.usdc === null ? Number.NaN : Number(b.usdc))).filter(Number.isFinite);
  return known.length === 0 ? null : known.reduce((n, v) => n + v, 0);
}

export function explorerTx(network: PaymentNetwork, hash: string): string {
  return `${network.explorer}/tx/${hash}`;
}

export function explorerAddress(network: PaymentNetwork, address: string): string {
  return `${network.explorer}/address/${address}`;
}

/* ------------------------------------------------------------------ */
/* Amounts                                                             */
/* ------------------------------------------------------------------ */

/** "0.05" USDC (or 0.05) to atomic units, exactly. Null if it is not a plain positive amount. */
export function toAtomic(amount: string | number, decimals: number): bigint | null {
  const s = typeof amount === 'number' ? amount.toFixed(decimals) : amount.trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const whole = m[1]!;
  const frac = (m[2] ?? '').replace(/0+$/, '');
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

/** Atomic units back to a decimal string with no trailing zeros: 50000n, 6 -> "0.05". */
export function fromAtomic(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** USDC is the dollar here: atomic USDC to a number of dollars, for rules and totals. */
export function usdcToUsd(atomic: bigint, decimals = 6): number {
  return Number(atomic) / 10 ** decimals;
}

/* ------------------------------------------------------------------ */
/* Spending rules                                                      */
/* ------------------------------------------------------------------ */

/** What a bot may spend. Only the person changes these (wallet.setRules); no tool can. */
export interface SpendingRules {
  /** The most one payment may be, in dollars. */
  perPaymentUsd: number;
  /** The most the bot may pay in one UTC day, every payment counted. */
  dailyUsd: number;
  /** At or under this, a payment goes ahead without a card while the person is around. */
  autoApproveUsd: number;
  /** What scheduled runs may spend in a UTC day. 0: scheduled runs never pay. */
  unattendedDailyUsd: number;
  /** Addresses (0x…) or hosts (api.example.com) it may pay. Empty: any. */
  allowedPayees: string[];
}

export const DEFAULT_SPENDING_RULES: SpendingRules = {
  perPaymentUsd: 1,
  dailyUsd: 5,
  autoApproveUsd: 0.1,
  unattendedDailyUsd: 0,
  allowedPayees: [],
};

/** Hard ceilings no setting can pass while payments are a Labs feature. */
export const SPENDING_CEILING = { perPaymentUsd: 100, dailyUsd: 500 } as const;

const money = (v: unknown, fallback: number, max: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(Math.round(n * 1e6) / 1e6, max);
};

/** Rules as stored or sent, cleaned: numbers in range, payees normalised, nothing extra. */
export function cleanSpendingRules(raw: unknown): SpendingRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SPENDING_RULES;
  const perPaymentUsd = money(r.perPaymentUsd, d.perPaymentUsd, SPENDING_CEILING.perPaymentUsd);
  const dailyUsd = money(r.dailyUsd, d.dailyUsd, SPENDING_CEILING.dailyUsd);
  const payees = Array.isArray(r.allowedPayees) ? r.allowedPayees : [];
  return {
    perPaymentUsd,
    dailyUsd,
    autoApproveUsd: Math.min(money(r.autoApproveUsd, d.autoApproveUsd, perPaymentUsd), perPaymentUsd),
    unattendedDailyUsd: Math.min(money(r.unattendedDailyUsd, d.unattendedDailyUsd, dailyUsd), dailyUsd),
    allowedPayees: [
      ...new Set(
        payees
          .filter((p): p is string => typeof p === 'string')
          .map((p) => normalisePayee(p))
          .filter((p): p is string => p !== null),
      ),
    ].slice(0, 50),
  };
}

/** Whether these rules let an agent spend more, more at once, more alone, or to more people than the ones before. */
export function looserSpending(was: SpendingRules, next: SpendingRules): boolean {
  if (next.perPaymentUsd > was.perPaymentUsd || next.dailyUsd > was.dailyUsd || next.autoApproveUsd > was.autoApproveUsd || next.unattendedDailyUsd > was.unattendedDailyUsd) return true;
  return was.allowedPayees.length > 0 && (next.allowedPayees.length === 0 || next.allowedPayees.some((p) => !was.allowedPayees.includes(p)));
}

/** `0xAbC…` to lower case, `https://API.example.com/x` to `api.example.com`; null if neither. */
export function normalisePayee(raw: string): string | null {
  const s = raw.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return s.toLowerCase();
  try {
    const host = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase();
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

export interface SpendRequest {
  amountUsd: number;
  /** The address paid. */
  payTo: string;
  /** For an x402 payment, the host that asked for it. */
  host?: string | null;
  network: string;
  unattended: boolean;
  /** False: the person never said yes to paying them, or not this much. It asks, whatever the limits are. Absent: not asked about. */
  known?: boolean;
}

export interface SpentSoFar {
  /** Today (UTC), every payment that went out or is going out. */
  todayUsd: number;
  /** Today (UTC), the ones made by scheduled runs. */
  unattendedTodayUsd: number;
}

export type SpendVerdict =
  | { verdict: 'allow'; why: string }
  | { verdict: 'ask'; why: string }
  | { verdict: 'refuse'; why: string };

/**
 * May this payment happen, and does a person have to say yes?
 *
 * Computed from stored rules and recorded payments only -- never from anything
 * the model said. The reasons are sentences the bot can pass on.
 */
export function evaluateSpend(rules: SpendingRules, req: SpendRequest, spent: SpentSoFar): SpendVerdict {
  const amount = req.amountUsd;
  const usd = (n: number): string => `$${n.toFixed(n < 1 ? 4 : 2).replace(/0+$/, '').replace(/\.$/, '')}`;
  if (!paymentNetwork(req.network)) {
    return { verdict: 'refuse', why: `Payments are only allowed on ${PAYMENT_NETWORKS.map((n) => n.name).join(', ')}.` };
  }
  if (!(amount > 0)) return { verdict: 'refuse', why: 'The amount is not a positive number.' };
  if (amount > rules.perPaymentUsd) {
    return { verdict: 'refuse', why: `${usd(amount)} is over this agent's limit of ${usd(rules.perPaymentUsd)} a payment.` };
  }
  if (spent.todayUsd + amount > rules.dailyUsd) {
    return {
      verdict: 'refuse',
      why: `That would make ${usd(spent.todayUsd + amount)} today, over this agent's daily limit of ${usd(rules.dailyUsd)}.`,
    };
  }
  if (rules.allowedPayees.length > 0) {
    const to = req.payTo.toLowerCase();
    const host = req.host?.toLowerCase() ?? null;
    const ok = rules.allowedPayees.some((p) => p === to || (host !== null && (host === p || host.endsWith(`.${p}`))));
    if (!ok) return { verdict: 'refuse', why: `${host ?? to} is not on this agent's list of payees.` };
  }
  /* PAYING SOMEONE NEW ALWAYS ASKS (Brandon, 2026-12-24): auto approve is for people and services the person approved before. */
  if (req.known === false) {
    const who = req.host ?? req.payTo;
    return req.unattended
      ? { verdict: 'refuse', why: `${who} is new, so the person approves it first, and nobody is watching this run.` }
      : { verdict: 'ask', why: `${who} is new, or asks for more than before, so it needs a yes.` };
  }
  if (req.unattended) {
    if (rules.unattendedDailyUsd <= 0) return { verdict: 'refuse', why: 'Scheduled runs of this agent may not pay. The person can allow it in the agent’s Wallet settings.' };
    if (amount > rules.autoApproveUsd) {
      return { verdict: 'refuse', why: `${usd(amount)} needs a person to approve it, and nobody is watching this run.` };
    }
    if (spent.unattendedTodayUsd + amount > rules.unattendedDailyUsd) {
      return { verdict: 'refuse', why: `Over the ${usd(rules.unattendedDailyUsd)} scheduled runs may spend today.` };
    }
    return { verdict: 'allow', why: `Within the scheduled-run allowance (${usd(spent.unattendedTodayUsd + amount)} of ${usd(rules.unattendedDailyUsd)} today).` };
  }
  if (amount <= rules.autoApproveUsd) {
    return { verdict: 'allow', why: `At or under ${usd(rules.autoApproveUsd)}, which goes ahead without asking.` };
  }
  return { verdict: 'ask', why: `Over ${usd(rules.autoApproveUsd)}, so it needs a yes.` };
}

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

export interface BotWallet {
  botId: Id;
  network: string;
  address: `0x${string}`;
  rules: SpendingRules;
  createdAt: IsoDate;
}

export type ChainPaymentKind = 'transfer' | 'x402';

/**
 * planned -> sent -> verified | mismatch | failed; or refused / expired.
 * `verified` is the only state that means the money moved as planned.
 */
export type ChainPaymentStatus = 'planned' | 'refused' | 'sent' | 'verified' | 'mismatch' | 'failed' | 'expired';

export interface BalanceChange {
  address: string;
  asset: string;
  /** Signed, atomic. */
  delta: string;
  decimals: number;
}

export interface PaymentPlanDetail {
  /** What the simulation said would happen. */
  simulated: { ok: boolean; error?: string; transfers: BalanceChange[] };
  /** Gas limit set for the transaction (transfers only; the facilitator pays gas for x402). */
  gasLimit?: string;
  /** The wallet nonce a transfer was signed with, written when it is sent: how one that can never land is told from one still on its way. */
  nonce?: number;
  /** What the agent said it is for, on one line. Its words, never a reason to pay. */
  why?: string;
  /** For x402: the resource and what the seller said it is. */
  resource?: { url: string; description?: string };
  /**
   * For x402: which signed authorization this payment is, so the chain can be asked what became of it.
   * Its EIP-3009 nonce and the unix second it runs out. Never the signature.
   */
  authorization?: { nonce: `0x${string}`; validBefore: number };
  verdict: SpendVerdict;
}

export interface ChainPayment {
  id: Id;
  botId: Id;
  runId: Id | null;
  kind: ChainPaymentKind;
  network: string;
  asset: string;
  /** Atomic units, as a string. */
  amount: string;
  amountUsd: number;
  from: string;
  payTo: string;
  /** For x402, the host that asked. */
  host: string | null;
  unattended: boolean;
  status: ChainPaymentStatus;
  plan: PaymentPlanDetail;
  txHash: string | null;
  /** What reading the receipt found, in a sentence. */
  verification: string | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** Statuses that count against today's spend: everything that went out or may still. */
export const COUNTED_STATUSES: readonly ChainPaymentStatus[] = ['sent', 'verified', 'mismatch'];

/** UTC day, as the rules count it. */
export function utcDay(iso: string): string {
  return iso.slice(0, 10);
}

export function spentSoFar(payments: readonly Pick<ChainPayment, 'status' | 'amountUsd' | 'unattended' | 'createdAt'>[], now: string): SpentSoFar {
  const today = utcDay(now);
  let todayUsd = 0;
  let unattendedTodayUsd = 0;
  for (const p of payments) {
    if (!COUNTED_STATUSES.includes(p.status) || utcDay(p.createdAt) !== today) continue;
    todayUsd += p.amountUsd;
    if (p.unattended) unattendedTodayUsd += p.amountUsd;
  }
  return { todayUsd, unattendedTodayUsd };
}

/** What the person sees about one bot's wallet. Never carries a key. */
export interface BotWalletView {
  botId: Id;
  enabled: boolean;
  wallet: BotWallet | null;
  network: PaymentNetwork;
  balances: { native: string | null; usdc: string | null; error?: string };
  /** The same wallet on every network it can pay on, `network` first. */
  on: NetworkBalance[];
  spent: SpentSoFar;
  payments: ChainPayment[];
}
