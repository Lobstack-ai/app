import type { Approval } from './domain.js';
import { isCheckoutTarget, parseCheckoutDetail } from './credentials.js';

/*
 * Spend limits on the approval card and the receipt (approved design,
 * 2026-12-15).
 *
 * An agent's monthly limit is its budget (`Bot.budgetUsd`, set in Spend or
 * the agent's settings). What counts against it is what the agent's work cost
 * AND the money it paid (store presence `paidMtdUsd`), so a card that spends
 * can say what is left after it, and that is what the gate then holds the
 * agent to (`budgetPaused`). No budget: nothing extra is shown.
 */

/** Money a card moves, as far as the card itself says. */
export interface PaymentOnCard {
  amountUsd: number;
  /** "card 4242", "bank account 6789", "its wallet". Null when the card does not say. */
  method: string | null;
}

/** "$412.00", "USD 412", "412.50 USD" -> 412. Null for anything not plainly US dollars. */
export function parseUsd(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = text.replace(/,/g, '').trim();
  const m = /^(?:US)?\$\s*(\d+(?:\.\d+)?)$/i.exec(t) ?? /^USD\s*(\d+(?:\.\d+)?)$/i.exec(t) ?? /^(\d+(?:\.\d+)?)\s*(?:USD|US\$)$/i.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** "Visa ending 4242" -> "card 4242"; "Bank account ending 6789" -> "bank account 6789". */
export function shortMethod(method: string): string {
  const last = /ending\s+(\d{2,6})/i.exec(method)?.[1];
  if (!last) return method;
  return /bank/i.test(method) ? `bank account ${last}` : `card ${last}`;
}

/** A wallet plan's card says "pay 412.00 USDC to …" (server payments/transfer.ts `describePlan`). */
const WALLET_PAY = /\bpay (\d+(?:\.\d+)?) USDC\b/;

/**
 * The money a `payment` card moves: a saved card or bank account filled at a
 * checkout (the page's total when it was read, else the agent's word), or a
 * plan from the agent's wallet (USDC, counted as dollars). Null for any other
 * card, and for one whose amount is not in dollars.
 */
export function paymentOnCard(a: Pick<Approval, 'kind' | 'target' | 'detail'>): PaymentOnCard | null {
  if (a.kind !== 'payment') return null;
  if (isCheckoutTarget(a.target)) {
    const d = parseCheckoutDetail(a.detail);
    if (!d) return null;
    const amountUsd = parseUsd(d.pageAmount) ?? parseUsd(d.statedAmount);
    return amountUsd === null ? null : { amountUsd, method: shortMethod(d.method) };
  }
  const wallet = WALLET_PAY.exec(a.detail ?? '');
  if (!wallet) return null;
  return { amountUsd: Number(wallet[1]), method: 'its wallet' };
}

/** Dollars on a limit line: whole dollars from $100 up, or when round ("$412 of $500", "$22"); cents otherwise ("$4.20"). */
export function limitUsd(usd: number): string {
  const v = Math.max(0, usd);
  if (v >= 100 || Number.isInteger(Math.round(v * 100) / 100)) return `$${Math.round(v).toLocaleString('en-US')}`;
  return `$${v.toFixed(2)}`;
}

/** Above this share of the limit the line turns amber and says what is left. */
export const NEAR_LIMIT = 0.9;

export interface LimitLine {
  /** "Ledger's limit this month". */
  label: string;
  /** "$412 of $500 after this". */
  amounts: string;
  /** 0..1, for the bar. */
  share: number;
  near: boolean;
  /** Near the limit only: "Approving leaves $22 for the rest of December." */
  note: string | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The line on a card that spends. `monthUsd` is what already counts against
 * the limit this month (`spendMtdUsd + paidMtdUsd`). Null with no limit, or
 * nothing to add.
 */
export function spendLimitLine(input: { botName: string; budgetUsd: number; monthUsd: number; amountUsd: number; now?: Date }): LimitLine | null {
  const { botName, budgetUsd, monthUsd, amountUsd } = input;
  if (!(budgetUsd > 0) || !(amountUsd >= 0)) return null;
  const after = Math.max(0, monthUsd) + amountUsd;
  const share = Math.min(1, after / budgetUsd);
  const near = after / budgetUsd > NEAR_LIMIT;
  const month = MONTHS[(input.now ?? new Date()).getMonth()]!;
  const left = budgetUsd - after;
  return {
    label: `${botName}’s limit this month`,
    amounts: `${limitUsd(after)} of ${limitUsd(budgetUsd)} after this`,
    share,
    near,
    note: !near ? null : left >= 0 ? `Approving leaves ${limitUsd(left)} for the rest of ${month}.` : `Approving goes ${limitUsd(-left)} over the limit for ${month}.`,
  };
}

/** The receipt's "<Agent> this month" figure: "$412 of $500". Null with no limit. */
export function monthAgainstLimit(monthUsd: number, budgetUsd: number): string | null {
  return budgetUsd > 0 ? `${limitUsd(monthUsd)} of ${limitUsd(budgetUsd)}` : null;
}

/**
 * What a run paid, from the payment cards it asked and a person (or its
 * wallet's rules) said yes to: "$412.00 · card 4242". Null when it paid nothing
 * the cards can name. Several payments: the total, and the method when they
 * share one.
 */
export function paidLine(approvals: readonly Pick<Approval, 'kind' | 'target' | 'detail' | 'state'>[]): string | null {
  const paid = approvals.filter((a) => a.state === 'granted').map(paymentOnCard).filter((p): p is PaymentOnCard => p !== null);
  if (paid.length === 0) return null;
  const total = paid.reduce((s, p) => s + p.amountUsd, 0);
  const methods = [...new Set(paid.map((p) => p.method).filter(Boolean))];
  return `$${total.toFixed(2)}${methods.length === 1 ? ` · ${methods[0]}` : ''}`;
}
