import type { Database } from 'better-sqlite3';
import {
  cleanSpendingRules,
  newId,
  nowIso,
  type BotWallet,
  type ChainPayment,
  type ChainPaymentKind,
  type ChainPaymentStatus,
  type Id,
  type PaymentPlanDetail,
  type SpendingRules,
} from '@harness/core';
import type { PaymentRepo } from '../types.js';

/**
 * Bot wallets and the payments they planned (migration 40).
 *
 * A wallet row is an address and its rules. The key that controls the address
 * is in the vault and nowhere here; see server/src/payments/wallet.ts.
 */

interface WalletRow {
  bot_id: string;
  network: string;
  address: string;
  rules_json: string;
  created_at: string;
}

interface PaymentRow {
  id: string;
  bot_id: string;
  run_id: string | null;
  kind: string;
  network: string;
  asset: string;
  amount: string;
  amount_usd: number;
  from_address: string;
  pay_to: string;
  host: string | null;
  unattended: number;
  status: string;
  plan_json: string;
  tx_hash: string | null;
  verification: string | null;
  created_at: string;
  updated_at: string;
}

const STATUSES: readonly ChainPaymentStatus[] = ['planned', 'refused', 'sent', 'verified', 'mismatch', 'failed', 'expired'];

function toWallet(r: WalletRow): BotWallet {
  let rules: unknown = {};
  try {
    rules = JSON.parse(r.rules_json);
  } catch {
    /* a damaged row keeps the defaults rather than failing the bot */
  }
  return { botId: r.bot_id, network: r.network, address: r.address as `0x${string}`, rules: cleanSpendingRules(rules), createdAt: r.created_at };
}

function toPayment(r: PaymentRow): ChainPayment {
  let plan: PaymentPlanDetail;
  try {
    plan = JSON.parse(r.plan_json) as PaymentPlanDetail;
  } catch {
    plan = { simulated: { ok: false, error: 'unreadable', transfers: [] }, verdict: { verdict: 'refuse', why: 'unreadable plan' } };
  }
  return {
    id: r.id,
    botId: r.bot_id,
    runId: r.run_id,
    kind: (r.kind === 'x402' ? 'x402' : 'transfer') as ChainPaymentKind,
    network: r.network,
    asset: r.asset,
    amount: r.amount,
    amountUsd: r.amount_usd,
    from: r.from_address,
    payTo: r.pay_to,
    host: r.host,
    unattended: r.unattended === 1,
    status: (STATUSES as readonly string[]).includes(r.status) ? (r.status as ChainPaymentStatus) : 'failed',
    plan,
    txHash: r.tx_hash,
    verification: r.verification,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function makePaymentRepo(db: Database): PaymentRepo {
  const getWallet = db.prepare('SELECT * FROM bot_wallet WHERE bot_id = ? AND network = ?');
  const insertWallet = db.prepare(
    'INSERT INTO bot_wallet (bot_id, network, address, rules_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const updateRules = db.prepare('UPDATE bot_wallet SET rules_json = ?, updated_at = ? WHERE bot_id = ? AND network = ? RETURNING *');
  const insertPayment = db.prepare(
    `INSERT INTO chain_payment (id, bot_id, run_id, kind, network, asset, amount, amount_usd, from_address, pay_to, host,
                                unattended, status, plan_json, tx_hash, verification, created_at, updated_at)
     VALUES (@id, @bot_id, @run_id, @kind, @network, @asset, @amount, @amount_usd, @from_address, @pay_to, @host,
             @unattended, @status, @plan_json, @tx_hash, @verification, @created_at, @updated_at)`,
  );
  const getPayment = db.prepare('SELECT * FROM chain_payment WHERE id = ?');
  const setStatus = db.prepare(
    `UPDATE chain_payment SET status = ?, tx_hash = COALESCE(?, tx_hash), verification = COALESCE(?, verification), updated_at = ?
     WHERE id = ? RETURNING *`,
  );
  // Compare-and-set: only a row still `planned` is taken, so a plan is claimed once.
  const claim = db.prepare(
    `UPDATE chain_payment SET status = @status, tx_hash = COALESCE(@tx_hash, tx_hash), verification = COALESCE(@verification, verification),
            unattended = COALESCE(@unattended, unattended),
            plan_json = CASE WHEN @nonce IS NULL THEN plan_json ELSE json_set(plan_json, '$.nonce', @nonce) END,
            updated_at = @now
     WHERE id = @id AND status = 'planned' RETURNING *`,
  );
  const byTxHash = db.prepare("SELECT * FROM chain_payment WHERE lower(tx_hash) = ? ORDER BY (status = 'failed'), created_at LIMIT 1");
  const listByBot = db.prepare('SELECT * FROM chain_payment WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?');
  const listSince = db.prepare('SELECT * FROM chain_payment WHERE bot_id = ? AND created_at >= ? ORDER BY created_at');
  const paidOther = db.prepare("SELECT 1 FROM chain_payment WHERE lower(pay_to) = lower(?) AND id <> ? AND status IN ('sent', 'verified') LIMIT 1");
  const listByRun = db.prepare('SELECT * FROM chain_payment WHERE run_id = ? ORDER BY created_at');

  return {
    wallet(botId: Id, network: string) {
      const row = getWallet.get(botId, network) as WalletRow | undefined;
      return row ? toWallet(row) : null;
    },
    createWallet(input: { botId: Id; network: string; address: string; rules: SpendingRules }) {
      const now = nowIso();
      insertWallet.run(input.botId, input.network, input.address, JSON.stringify(cleanSpendingRules(input.rules)), now, now);
      return toWallet(getWallet.get(input.botId, input.network) as WalletRow);
    },
    setRules(botId: Id, network: string, rules: SpendingRules) {
      const row = updateRules.get(JSON.stringify(cleanSpendingRules(rules)), nowIso(), botId, network) as WalletRow | undefined;
      if (!row) throw new Error(`no wallet for ${botId} on ${network}`);
      return toWallet(row);
    },
    record(input) {
      const now = nowIso();
      const id = newId('pay');
      insertPayment.run({
        id,
        bot_id: input.botId,
        run_id: input.runId,
        kind: input.kind,
        network: input.network,
        asset: input.asset,
        amount: input.amount,
        amount_usd: input.amountUsd,
        from_address: input.from,
        pay_to: input.payTo,
        host: input.host,
        unattended: input.unattended ? 1 : 0,
        status: input.status,
        plan_json: JSON.stringify(input.plan),
        tx_hash: null,
        verification: null,
        created_at: now,
        updated_at: now,
      });
      return toPayment(getPayment.get(id) as PaymentRow);
    },
    get(id: Id) {
      const row = getPayment.get(id) as PaymentRow | undefined;
      return row ? toPayment(row) : null;
    },
    setStatus(id: Id, status: ChainPaymentStatus, extra: { txHash?: string | null; verification?: string | null } = {}) {
      const row = setStatus.get(status, extra.txHash?.toLowerCase() ?? null, extra.verification ?? null, nowIso(), id) as PaymentRow | undefined;
      if (!row) throw new Error(`payment not found: ${id}`);
      return toPayment(row);
    },
    claim(id: Id, status: ChainPaymentStatus, extra: { txHash?: string | null; verification?: string | null; unattended?: boolean; nonce?: number } = {}) {
      const row = claim.get({
        id,
        status,
        tx_hash: extra.txHash?.toLowerCase() ?? null,
        verification: extra.verification ?? null,
        unattended: extra.unattended === undefined ? null : extra.unattended ? 1 : 0,
        nonce: extra.nonce ?? null,
        now: nowIso(),
      }) as PaymentRow | undefined;
      return row ? toPayment(row) : null;
    },
    byTxHash(txHash: string) {
      const row = byTxHash.get(txHash.toLowerCase()) as PaymentRow | undefined;
      return row ? toPayment(row) : null;
    },
    listByBot(botId: Id, limit = 50) {
      return (listByBot.all(botId, limit) as PaymentRow[]).map(toPayment);
    },
    listSince(botId: Id, sinceIso: string) {
      return (listSince.all(botId, sinceIso) as PaymentRow[]).map(toPayment);
    },
    paidBefore(payTo: string, except: Id) {
      return paidOther.get(payTo, except) !== undefined;
    },
    listByRun(runId: Id) {
      return (listByRun.all(runId) as PaymentRow[]).map(toPayment);
    },
  };
}
