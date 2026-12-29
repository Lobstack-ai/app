/**
 * A bot's wallet, its rules, and the one decision about whether a payment may
 * go ahead. docs/specs/agent-payments.md is the reader's guide.
 *
 * THE KEY
 *
 * Made here with viem's generatePrivateKey, stored in the vault (AES-256-GCM,
 * its own key from the OS credential store) under `wallet:<bot>:<network>`,
 * registered with the redactor so it can never reach a log or a stored row,
 * and read back only by `account()` to sign a payment that has a plan. No
 * tool returns it, no RPC returns it, and the database holds the address only.
 */
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
  DEFAULT_PAYMENT_NETWORK,
  DEFAULT_SPENDING_RULES,
  evaluateSpend,
  fromAtomic,
  networkOf,
  networksWith,
  spentSoFar,
  utcDay,
  type BotWallet,
  type BotWalletView,
  type ChainPayment,
  type Id,
  type NetworkBalance,
  type PaymentNetwork,
  type PermissionAsk,
  type PolicyOutcome,
  type SpendingRules,
  type SpendVerdict,
} from '@harness/core';
import type { Store } from '@harness/store';
import { rememberSecretForRedaction, vaultUpdate, type SecretVault } from '../vault.js';
import { balancesOf, type ChainDeps } from './chain.js';

/** A plan older than this is not acted on: the balances it simulated may be gone. */
export const PLAN_TTL_MS = 15 * 60_000;

/** `pay_` + 20 hex: how a plan is named on its card, and found again from it. */
export const PLAN_ID_RE = /\b(pay_[0-9a-f]{20})\b/;

/** The wallet row and the vault disagree: said plainly, because "the key is missing" would send someone looking for the wrong thing. */
export const WALLET_KEY_MISMATCH =
  'This agent’s wallet address does not match the key saved on this computer, so it cannot pay. Nothing was sent.';

export const FROZEN = 'The person froze all payments. Nothing can be paid until they turn that off in Wallet.';

export interface Payees {
  knows(id: string, usd: number): boolean;
  approve(p: { id: string; usd: number; paid?: boolean }): void;
}

export class PaymentService {
  readonly network: PaymentNetwork;

  constructor(
    private readonly store: Store,
    private readonly vault: SecretVault,
    private readonly deps: ChainDeps = {},
    network: PaymentNetwork = DEFAULT_PAYMENT_NETWORK,
    /** The person's one switch over every agent's payments (mine.ts). */
    private readonly frozen: () => boolean = () => false,
    /** Why this amount would pass the day's limit for every agent together (mine.ts). */
    private readonly overDay: (amountUsd: number, exceptId?: Id) => string | null = () => null,
    /** Who the person said yes to paying (mine.ts). Absent: nobody is asked about as new. */
    private readonly payees: Payees | null = null,
  ) {
    this.network = network;
  }

  /** Everywhere this wallet can pay, its own first: one key, so one address on all of them. */
  get networks(): PaymentNetwork[] {
    return networksWith(this.network);
  }
  /** The one a payment was planned on. */
  networkOf(p: Pick<ChainPayment, 'network'>): PaymentNetwork {
    return p.network === this.network.id ? this.network : networkOf(p.network);
  }

  /** Settings, Advanced: Agent payments. */
  enabled(): boolean {
    return this.store.workspace.get().labsPayments === true;
  }

  /** Where its key is kept, for deleting it with its agent. */
  vaultRef(botId: Id): string {
    return this.ref(botId);
  }

  private ref(botId: Id): string {
    return `wallet:${botId}:${this.network.id}`;
  }

  wallet(botId: Id): BotWallet | null {
    return this.store.payments.wallet(botId, this.network.id);
  }

  /**
   * Give a bot its own wallet, once. A second call returns the first.
   *
   * One at a time for the whole vault (`vaultUpdate`), not for this object:
   * the RPC layer makes a new PaymentService for every call, so a queue kept
   * here would let two calls each make a key, the second key written over the
   * first in the vault while the first's address went into the database --
   * an address whose key is gone. The row and the vault are looked at inside
   * the turn, so the second call finds what the first made.
   */
  create(botId: Id): Promise<BotWallet> {
    return vaultUpdate(this.vault, async () => {
      this.store.bots.require(botId);
      const existing = this.wallet(botId);
      if (existing) {
        const key = (await this.vault.get(this.ref(botId))).privateKey;
        if (!key) throw new Error('This agent has a wallet address but its key is missing from this computer. It cannot pay.');
        if (!this.keyMatches(key, existing.address)) throw new Error(WALLET_KEY_MISMATCH);
        return existing;
      }
      const privateKey = generatePrivateKey();
      rememberSecretForRedaction(privateKey);
      const account = privateKeyToAccount(privateKey);
      await this.vault.put(this.ref(botId), { privateKey });
      return this.store.payments.createWallet({ botId, network: this.network.id, address: account.address, rules: DEFAULT_SPENDING_RULES });
    });
  }

  /** Whether a saved key is the key of this address. A damaged key is not. */
  private keyMatches(key: string, address: string): boolean {
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) return false;
    return privateKeyToAccount(key as `0x${string}`).address.toLowerCase() === address.toLowerCase();
  }

  /** The signer. Only plan-bound code calls this (transfer.ts, x402.ts). */
  async account(botId: Id): Promise<PrivateKeyAccount | null> {
    const key = (await this.vault.get(this.ref(botId))).privateKey;
    if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
    rememberSecretForRedaction(key);
    return privateKeyToAccount(key as `0x${string}`);
  }

  setRules(botId: Id, rules: SpendingRules): BotWallet {
    if (!this.wallet(botId)) throw new Error('This agent has no wallet yet.');
    return this.store.payments.setRules(botId, this.network.id, rules);
  }

  spent(botId: Id, exceptPaymentId?: Id): ReturnType<typeof spentSoFar> {
    const now = new Date().toISOString();
    const dayStart = `${now.slice(0, 10)}T00:00:00.000Z`;
    const list = this.store.payments.listSince(botId, dayStart).filter((p) => p.id !== exceptPaymentId);
    return spentSoFar(list, now);
  }

  /** An x402 payment is about to leave. It got here by the gate: a new payee, or a dearer one, was the person's own yes. */
  sending(p: ChainPayment): void {
    this.payees?.approve({ id: p.host ?? p.payTo, usd: p.amountUsd, paid: true });
  }

  /** The rules' answer for a payment, from stored rules and recorded payments only. */
  verdict(botId: Id, p: Pick<ChainPayment, 'amountUsd' | 'payTo' | 'host' | 'network' | 'unattended'> & { id?: Id }): SpendVerdict {
    if (this.frozen()) return { verdict: 'refuse', why: FROZEN };
    const w = this.wallet(botId);
    if (!w) return { verdict: 'refuse', why: 'This agent has no wallet. The person creates one in the agent’s settings, under Wallet.' };
    const own = evaluateSpend(
      w.rules,
      { amountUsd: p.amountUsd, payTo: p.payTo, host: p.host, network: p.network, unattended: p.unattended, ...(this.payees ? { known: this.payees.knows(p.host ?? p.payTo, p.amountUsd) } : {}) },
      this.spent(botId, p.id),
    );
    const over = own.verdict === 'refuse' ? null : this.overDay(p.amountUsd, p.id);
    return over ? { verdict: 'refuse', why: over } : own;
  }

  /** A planned payment this bot may act on now, or the reason it may not. */
  actionable(botId: Id, planId: Id): { payment: ChainPayment } | { refused: string } {
    const p = this.store.payments.get(planId);
    if (!p || p.botId !== botId) return { refused: `There is no plan ${planId} for this agent.` };
    if (p.status !== 'planned') return { refused: `Plan ${planId} is ${p.status}, so it cannot be acted on again. Make a new plan.` };
    if (Date.now() - Date.parse(p.createdAt) > PLAN_TTL_MS) {
      this.store.payments.setStatus(p.id, 'expired');
      return { refused: `Plan ${planId} is over 15 minutes old. Make a new one: balances may have changed.` };
    }
    return { payment: p };
  }

  /**
   * Take a planned payment for sending, or throw the reason it may not go.
   *
   * The plan is read again, judged again against today's payments, and marked
   * `sent` (which counts against the limits) in one step with no await in it.
   * So of two sends running at once, the second is judged with the first
   * already counted, and one plan is taken once. Call it last, right before
   * the bytes leave; `txHash` and `nonce` are the transaction about to go out.
   *
   * It also refuses a plan made on an earlier UTC day (the limits count a
   * payment on the day its plan was made, so that one would count against no
   * day), refuses a transaction another payment already holds (two payments
   * must never share one transfer), and writes down who is sending it, so the
   * scheduled-run allowance counts what scheduled runs sent.
   */
  claim(botId: Id, planId: Id, unattended: boolean, txHash?: string, nonce?: number): ChainPayment {
    const out = this.store.tx((): { payment: ChainPayment } | { refused: string } => {
      const found = this.actionable(botId, planId);
      if ('refused' in found) return found;
      const stale = madeOnAnEarlierDay(found.payment);
      if (stale) {
        this.store.payments.setStatus(planId, 'expired', { verification: stale });
        return { refused: stale };
      }
      const twin = txHash ? this.store.payments.byTxHash(txHash) : null;
      if (twin && twin.id !== planId && twin.status !== 'failed') {
        this.store.payments.setStatus(planId, 'failed', { verification: `Not sent: it would have been the very same transaction as plan ${twin.id}` });
        return { refused: `Plan ${planId} would have been the very same transaction as plan ${twin.id}, which is ${twin.status}. Nothing was sent for it. Make a new plan.` };
      }
      const v = this.verdict(botId, { ...found.payment, unattended });
      if (v.verdict === 'refuse') {
        this.store.payments.setStatus(planId, 'refused', { verification: v.why });
        return { refused: v.why };
      }
      const taken = this.store.payments.claim(planId, 'sent', { txHash, unattended, nonce });
      /* It got here by the gate: a new payee, or a dearer one, was the person's own yes. */
      if (taken) this.payees?.approve({ id: taken.host ?? taken.payTo, usd: taken.amountUsd, paid: true });
      return taken ? { payment: taken } : { refused: `Plan ${planId} is ${this.store.payments.get(planId)?.status ?? 'gone'}, so it cannot be acted on again. Make a new plan.` };
    });
    if ('refused' in out) throw new Error(out.refused);
    return out.payment;
  }

  /**
   * The approval policy for a `payment` ask (Orchestrator.policyFor).
   *
   * The plan is found from its id on the card, so what is judged is what the
   * person would be shown. Re-judged here with today's payments, not trusted
   * from planning time.
   */
  policy(botId: Id, ask: PermissionAsk, unattended: boolean): PolicyOutcome {
    if (!this.enabled()) return { action: 'auto_deny', reason: 'Payments are off. The person turns them on in Settings, under Advanced.' };
    const id = PLAN_ID_RE.exec(ask.detail)?.[1];
    if (!id) {
      // paid_fetch on a page that asked for nothing: there is nothing to pay.
      if (/^No payment needed\b/.test(ask.detail)) return { action: 'auto_approve', reason: 'Nothing to pay.' };
      return { action: 'auto_deny', reason: 'A payment needs a plan, and this call has none.' };
    }
    const found = this.actionable(botId, id);
    if ('refused' in found) return { action: 'auto_deny', reason: found.refused };
    const p = found.payment;
    if (!p.plan.simulated.ok) return { action: 'auto_deny', reason: `The simulation says it would fail: ${p.plan.simulated.error ?? 'unknown reason'}.` };
    const v = this.verdict(botId, { ...p, unattended });
    if (v.verdict === 'refuse') {
      this.store.payments.setStatus(p.id, 'refused', { verification: v.why });
      return { action: 'auto_deny', reason: v.why };
    }
    if (v.verdict === 'allow') return { action: 'auto_approve', reason: v.why };
    if (unattended) return { action: 'auto_deny', reason: 'A person has to approve this payment, and nobody is watching this run.' };
    return { action: 'ask' };
  }

  async view(botId: Id): Promise<BotWalletView> {
    const wallet = this.wallet(botId);
    const on = wallet ? await balancesOn(this.networks, wallet.address, this.deps) : [];
    const home = on[0];
    return {
      botId,
      enabled: this.enabled(),
      wallet,
      network: this.network,
      balances: home ? { native: home.native, usdc: home.usdc, ...(home.error ? { error: home.error } : {}) } : { native: null, usdc: null },
      on,
      spent: this.spent(botId),
      payments: this.store.payments.listByBot(botId, 25),
    };
  }
}

/** What an address holds on each network. One that can't be read says so, and the others still show. */
export function balancesOn(networks: readonly PaymentNetwork[], address: `0x${string}`, deps: ChainDeps): Promise<NetworkBalance[]> {
  return Promise.all(
    networks.map(async (network): Promise<NetworkBalance> => {
      try {
        const b = await balancesOf(network, address, deps);
        return { network, native: fromAtomic(b.native, network.native.decimals), usdc: fromAtomic(b.usdc, network.usdc.decimals) };
      } catch (err) {
        return { network, native: null, usdc: null, error: `Could not read balances from ${network.name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` };
      }
    }),
  );
}

/**
 * Why a plan made on an earlier UTC day may not be sent, or null when it was made today.
 * The limits count a payment on the day its plan was made, so one made before
 * midnight and sent after it would count against no day at all.
 */
export function madeOnAnEarlierDay(p: Pick<ChainPayment, 'id' | 'createdAt'>): string | null {
  if (utcDay(p.createdAt) === utcDay(new Date().toISOString())) return null;
  return `Plan ${p.id} was made before midnight UTC, and the daily limits count by the day. Nothing was sent. Make a new plan.`;
}
