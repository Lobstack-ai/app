/**
 * The person's own wallet, moving money, and the switch that stops every
 * agent's payments.
 *
 * Kept beside their other personal things (`me/money.json`), not in a
 * workspace: it is theirs, whichever company is open. The file holds the
 * address, the moves and the switch. The key is in the vault, like an agent's
 * (service.ts), and leaves it only to sign a move the person was shown.
 *
 * plan: work out the fee and try the move on the network without making it.
 * send: the plan they saw, once. It is written down as sent, with its hash,
 *       before anything leaves, so a crash in between can't send it twice.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BaseError, createWalletClient, isAddress, keccak256, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
  COUNTED_STATUSES,
  DAY_LIMIT_MAX_USD,
  DAY_LIMIT_USD,
  DEFAULT_PAYMENT_NETWORK,
  explorerTx,
  fromAtomic,
  networkOf,
  networksWith,
  newId,
  nowIso,
  toAtomic,
  type ApprovedPayee,
  utcDay,
  type ChainPayment,
  type Id,
  type MoneyKind,
  type MoneyMove,
  type MoneySpending,
  type MyMoneyView,
  type PaymentNetwork,
} from '@harness/core';
import type { Store } from '@harness/store';
import { rememberSecretForRedaction, vaultUpdate, type SecretVault } from '../vault.js';
import { balancesOf, chainFor, publicClient, readReceipt, seenOnChain, simulateCalls, transportFor, usdcTransferData, type ChainDeps } from './chain.js';
import { oneSendAtATime } from './sendQueue.js';
import { balancesOn, PLAN_TTL_MS } from './service.js';

interface Saved {
  address: `0x${string}` | null;
  frozen: boolean;
  dayLimitUsd: number;
  moves: (MoneyMove & { gas: string; value: string })[];
  /** Who the person said yes to paying. */
  approved: ApprovedPayee[];
}
const KEEP = 500;
const startOfUtcDay = (): string => `${utcDay(nowIso())}T00:00:00.000Z`;
const FEE_MARGIN = 115n;
/** How long until a send no network has heard of is called failed. */
const LOST_AFTER_MS = 10 * 60_000;

export interface MovePlan extends Pick<MoneyMove, 'from' | 'to' | 'kind' | 'amount'> {
  fromAddress: `0x${string}`;
  toAddress: string;
  /** Which network it moves on. Absent: the wallet's own. */
  network?: string;
}

const said = (err: unknown): string => (err instanceof BaseError ? err.shortMessage : err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 200);

export class MyMoney {
  private s: Saved = { address: null, frozen: false, dayLimitUsd: DAY_LIMIT_USD, moves: [], approved: [] };
  private stores: () => readonly Store[] = () => [];

  constructor(
    private readonly file: string | null,
    private readonly vault: SecretVault,
    private readonly deps: ChainDeps & { waitMs?: number } = {},
    readonly network: PaymentNetwork = DEFAULT_PAYMENT_NETWORK,
  ) {
    if (!file) return;
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return; // Nothing saved yet.
    }
    /* A damaged file must not read as "no wallet, not frozen": it stops here and says so. */
    this.s = { ...this.s, ...(JSON.parse(text) as Partial<Saved>) };
  }

  private save(next: Partial<Saved>): void {
    this.s = { ...this.s, ...next };
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const part = `${this.file}.part`;
    writeFileSync(part, JSON.stringify(this.s), { mode: 0o600 });
    renameSync(part, this.file);
  }
  private change(id: Id, to: Partial<MoneyMove>): MoneyMove {
    this.save({ moves: this.s.moves.map((m) => (m.id === id ? { ...m, ...to } : m)) });
    return this.move(id)!;
  }
  private move(id: Id): Saved['moves'][number] | undefined {
    return this.s.moves.find((m) => m.id === id);
  }

  get frozen(): boolean {
    return this.s.frozen;
  }
  freeze(on: boolean): void {
    this.save({ frozen: on });
  }
  /** Newest payment first. */
  get approved(): ApprovedPayee[] {
    return [...this.s.approved].sort((a, b) => (b.lastPaidAt ?? b.approvedAt).localeCompare(a.lastPaidAt ?? a.approvedAt));
  }
  knows(id: string, usd: number): boolean {
    const p = this.s.approved.find((x) => x.id === id.toLowerCase());
    return p !== undefined && usd <= p.mostUsd + 1e-9;
  }
  approve(p: { id: string; name?: string; usd: number; paid?: boolean }): void {
    const id = p.id.toLowerCase();
    const at = new Date().toISOString();
    const had = this.s.approved.find((x) => x.id === id);
    const next: ApprovedPayee = { id, name: p.name?.trim() || had?.name || id, mostUsd: Math.max(p.usd, had?.mostUsd ?? 0), approvedAt: had?.approvedAt ?? at, lastPaidAt: p.paid ? at : (had?.lastPaidAt ?? null) };
    this.save({ approved: [next, ...this.s.approved.filter((x) => x.id !== id)].slice(0, KEEP) });
  }
  unapprove(id: string): void {
    this.save({ approved: this.s.approved.filter((x) => x.id !== id.toLowerCase()) });
  }
  get address(): `0x${string}` | null {
    return this.s.address;
  }

  /** Every company's agents spend from the same day. Set once they are open. */
  countIn(stores: () => readonly Store[]): void {
    this.stores = stores;
  }
  private paid(since: string): Array<ChainPayment & { store: Store }> {
    return this.stores().flatMap((store) =>
      store.bots
        .list({ includeArchived: true })
        .flatMap((b) => store.payments.listSince(b.id, since))
        .filter((x) => COUNTED_STATUSES.includes(x.status))
        .map((x) => ({ ...x, store })),
    );
  }
  get dayLimitUsd(): number {
    return this.s.dayLimitUsd;
  }
  setDayLimit(usd: number): void {
    if (!Number.isFinite(usd) || usd < 0 || usd > DAY_LIMIT_MAX_USD) throw new Error(`Pick a limit up to $${DAY_LIMIT_MAX_USD.toLocaleString('en-US')} a day.`);
    this.save({ dayLimitUsd: Math.round(usd * 100) / 100 });
  }
  /** Why this payment would put every agent together over the day's limit, or null. */
  overDay(amountUsd: number, exceptId?: Id): string | null {
    const spent = this.paid(startOfUtcDay()).reduce((n, x) => n + (x.id === exceptId ? 0 : x.amountUsd), 0);
    if (spent + amountUsd <= this.s.dayLimitUsd) return null;
    return `All agents together may pay $${this.s.dayLimitUsd} a day, and this would pass it. It can be paid tomorrow, or the person can raise the limit in Settings, under Spending.`;
  }
  spending(): MoneySpending {
    const today = utcDay(nowIso());
    const paid = this.paid(`${today.slice(0, 8)}01T00:00:00.000Z`).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const byDay = new Map<string, number>();
    for (const x of paid) byDay.set(utcDay(x.createdAt), (byDay.get(utcDay(x.createdAt)) ?? 0) + x.amountUsd);
    const days = Array.from({ length: Number(today.slice(8)) }, (_, i) => {
      const day = `${today.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
      return { day, usd: byDay.get(day) ?? 0 };
    });
    return {
      frozen: this.s.frozen,
      limitUsd: this.s.dayLimitUsd,
      todayUsd: byDay.get(today) ?? 0,
      monthUsd: days.reduce((n, d) => n + d.usd, 0),
      days,
      today: paid
        .filter((x) => utcDay(x.createdAt) === today)
        .map((x) => ({
          id: x.id,
          botId: x.botId,
          botName: x.store.bots.get(x.botId)?.name ?? 'An agent',
          to: x.host ?? x.payTo,
          usd: x.amountUsd,
          at: x.createdAt,
          unattended: x.unattended,
          approved: x.runId !== null && x.store.approvals.listByRun(x.runId).some((a) => a.state === 'granted' && a.decidedBy === 'person' && a.detail.includes(x.id)),
        })),
    };
  }

  /** Everywhere it can hold money, its own network first. One key, so one address on all of them. */
  get networks(): PaymentNetwork[] {
    return networksWith(this.network);
  }
  private on(id: string): PaymentNetwork {
    return id === this.network.id ? this.network : networkOf(id);
  }

  private get ref(): string {
    return `wallet:me:${this.network.id}`;
  }

  /** Make the wallet, once. A key already in the vault is used, never written over. */
  create(): Promise<`0x${string}`> {
    return vaultUpdate(this.vault, async () => {
      const had = (await this.vault.get(this.ref)).privateKey;
      if (!had && this.s.address) throw new Error('Your wallet’s key is missing from this computer, so it can’t be used here.');
      const key = (had ?? generatePrivateKey()) as Hex;
      rememberSecretForRedaction(key);
      if (!had) await this.vault.put(this.ref, { privateKey: key });
      const address = privateKeyToAccount(key).address;
      if (address !== this.s.address) this.save({ address });
      return address;
    });
  }

  async account(): Promise<PrivateKeyAccount | null> {
    const key = (await this.vault.get(this.ref)).privateKey;
    if (!key) return null;
    rememberSecretForRedaction(key);
    return privateKeyToAccount(key as Hex);
  }

  async view(): Promise<MyMoneyView> {
    await this.settle();
    const on = this.s.address ? await balancesOn(this.networks, this.s.address, this.deps) : [];
    const home = on[0];
    return {
      address: this.s.address,
      network: this.network,
      balances: home ? { usd: home.usdc, fees: home.native, ...(home.error ? { error: `${home.network.name} can’t be reached` } : {}) } : { usd: null, fees: null },
      on,
      frozen: this.s.frozen,
      moves: this.s.moves.filter((m) => m.status !== 'planned').map(({ gas: _g, value: _v, ...m }) => m).reverse(),
    };
  }

  private decimals(kind: MoneyKind, net: PaymentNetwork): number {
    return kind === 'usd' ? net.usdc.decimals : net.native.decimals;
  }

  async plan(p: MovePlan): Promise<MoneyMove> {
    const net = p.network ? this.networks.find((n) => n.id === p.network) : this.network;
    if (!net) throw new Error('This wallet isn’t on that network.');
    if (!isAddress(p.toAddress)) throw new Error('That isn’t a wallet address. It starts with 0x and has 42 characters. If you typed it, check each letter.');
    if (/^0x0{40}$/.test(p.toAddress)) throw new Error('Nobody owns that address. Money sent there is gone.');
    if (p.toAddress.toLowerCase() === net.usdc.address.toLowerCase()) throw new Error('That is the address of the money itself, not a wallet. Money sent there is gone.');
    if (p.toAddress.toLowerCase() === p.fromAddress.toLowerCase()) throw new Error('That is the same wallet.');
    const value = toAtomic(p.amount, this.decimals(p.kind, net));
    if (value === null || value <= 0n) throw new Error('Type an amount, like 12.50');
    const to = p.toAddress as `0x${string}`;
    const has = await balancesOf(net, p.fromAddress, this.deps).catch((err: unknown) => {
      throw new Error(`${net.name} can’t be reached: ${said(err)}`);
    });
    if (p.kind === 'usd' && has.usdc < value) throw new Error(`There is ${fromAtomic(has.usdc, net.usdc.decimals)} in that wallet${this.networks.length > 1 ? ` on ${net.name}` : ''}.`);
    if (has.native === 0n) throw new Error(`That wallet has no ${net.native.symbol} for the network’s fee. Add a little first.`);
    const call = p.kind === 'usd' ? { to: net.usdc.address, data: usdcTransferData(to, value) } : { to, value };
    let gas: bigint;
    let price: bigint;
    try {
      const client = publicClient(net, this.deps);
      if (p.kind === 'usd') {
        const [sim] = await simulateCalls(net, [{ from: p.fromAddress, to: net.usdc.address, data: usdcTransferData(to, value) }], this.deps);
        if (!sim?.ok) throw new Error(sim?.error ?? 'the network said no');
      }
      [gas, price] = await Promise.all([client.estimateGas({ account: p.fromAddress, ...call }), client.getGasPrice()]);
    } catch (err) {
      throw new Error(`${net.name} says this won’t go through: ${said(err)}`);
    }
    gas = (gas * FEE_MARGIN) / 100n;
    /* Twice today's price: the most a transaction may offer below, so the fee shown is never less than the fee paid. */
    const fee = gas * price * 2n;
    const needs = fee + (p.kind === 'fees' ? value : 0n);
    if (has.native < needs) {
      throw new Error(`That wallet has ${fromAtomic(has.native, 18)} ${net.native.symbol}. This needs up to ${fromAtomic(needs, 18)} with the network’s fee.`);
    }
    const move: Saved['moves'][number] = {
      id: newId('mov'),
      from: p.from,
      to: p.to,
      fromAddress: p.fromAddress,
      toAddress: to,
      kind: p.kind,
      amount: fromAtomic(value, this.decimals(p.kind, net)),
      fee: fromAtomic(fee, net.native.decimals),
      network: net.id,
      status: 'planned',
      note: null,
      txHash: null,
      createdAt: new Date().toISOString(),
      gas: gas.toString(),
      value: value.toString(),
    };
    const old = Date.now() - PLAN_TTL_MS;
    this.save({ moves: [...this.s.moves.filter((m) => m.status !== 'planned' || Date.parse(m.createdAt) > old), move].slice(-KEEP) });
    const { gas: _g, value: _v, ...shown } = move;
    return shown;
  }

  /** A plan that can still be sent. */
  planned(id: Id): MoneyMove | null {
    const m = this.move(id);
    return m?.status === 'planned' && Date.now() - Date.parse(m.createdAt) <= PLAN_TTL_MS ? m : null;
  }

  /** Send a plan the person was shown. `account` signs for the wallet it leaves. */
  send(id: Id, account: PrivateKeyAccount | null): Promise<MoneyMove> {
    const m = this.move(id);
    if (!m) return Promise.reject(new Error('That move isn’t here any more. Start again.'));
    if (!account || account.address.toLowerCase() !== m.fromAddress.toLowerCase()) return Promise.reject(new Error('That wallet’s key isn’t on this computer, so nothing was sent.'));
    const net = this.on(m.network);
    return oneSendAtATime(`${net.id}:${m.fromAddress.toLowerCase()}`, async () => {
      const now = this.move(id);
      if (now?.status !== 'planned') throw new Error('That was already sent.');
      if (Date.now() - Date.parse(m.createdAt) > PLAN_TTL_MS) throw new Error('That was too long ago, and the fee may have changed. Start again.');
      const client = createWalletClient({ account, chain: chainFor(net), transport: transportFor(net, this.deps) });
      let raw: Hex;
      try {
        const price = await publicClient(net, this.deps).getGasPrice();
        const most = (BigInt(toAtomic(m.fee, net.native.decimals) ?? 0n) / BigInt(m.gas)) as bigint;
        if (price > most) throw new Error('the network’s fee went up since you looked');
        const value = BigInt(m.value);
        const request = await client.prepareTransactionRequest({
          ...(m.kind === 'usd' ? { to: net.usdc.address, data: usdcTransferData(m.toAddress, value) } : { to: m.toAddress, value }),
          gas: BigInt(m.gas),
          maxFeePerGas: most,
          maxPriorityFeePerGas: price < most ? price : most,
        });
        raw = await client.signTransaction(request as Parameters<typeof client.signTransaction>[0]);
      } catch (err) {
        return this.change(id, { status: 'failed', note: `Not sent: ${said(err)}. No money moved` });
      }
      const txHash = keccak256(raw);
      this.change(id, { status: 'sent', txHash });
      let refusal: string | null = null;
      try {
        await client.sendRawTransaction({ serializedTransaction: raw });
      } catch (err) {
        refusal = said(err);
      }
      const done = await this.look(id, this.deps.waitMs ?? 20_000);
      if (done.status !== 'sent' || !refusal) return done;
      return this.change(id, { note: `The network didn’t confirm it (${refusal}). It may still go through` });
    });
  }

  /** Read what became of a sent move. */
  private async look(id: Id, waitMs: number): Promise<MoneyMove> {
    const m = this.move(id)!;
    const hash = m.txHash as Hex;
    const net = this.on(m.network);
    const receipt = await readReceipt(net, hash, { ...this.deps, waitMs });
    if (receipt.status !== 'missing') {
      return this.change(id, receipt.ok ? { status: 'done', note: null } : { status: 'failed', note: `The network turned it down. No money moved. ${explorerTx(net, hash)}` });
    }
    if (Date.now() - Date.parse(m.createdAt) > LOST_AFTER_MS + PLAN_TTL_MS && (await seenOnChain(net, hash, this.deps)) === 'nowhere') {
      return this.change(id, { status: 'failed', note: 'No network has it, so it didn’t go out. Check your balance before you send it again' });
    }
    return m;
  }

  private async settle(): Promise<void> {
    for (const m of this.s.moves.filter((x) => x.status === 'sent')) await this.look(m.id, 0).catch(() => undefined);
  }
}
