import type { Id, IsoDate } from './domain.js';
import type { PaymentNetwork } from './payments.js';

/**
 * The person's own wallet, and money they move themselves: in, out, and to
 * and from their agents. An agent has no tool that reaches any of it.
 * See server/src/payments/mine.ts.
 */

/** The dollar (USDC), or the network's own coin, which pays its fees. */
export type MoneyKind = 'usd' | 'fees';

export type MoneyFrom = { who: 'me' } | { who: 'agent'; botId: Id };
export type MoneyTo = MoneyFrom | { who: 'address'; address: string };

export type MoveStatus = 'planned' | 'sent' | 'done' | 'failed';

export interface MoneyMove {
  id: Id;
  from: MoneyFrom;
  to: MoneyTo;
  fromAddress: `0x${string}`;
  toAddress: `0x${string}`;
  kind: MoneyKind;
  /** As a person writes it: "12.5". */
  amount: string;
  /** The most the network's fee can be, in its own coin. */
  fee: string;
  network: string;
  status: MoveStatus;
  /** What happened, said plainly. */
  note: string | null;
  txHash: string | null;
  createdAt: IsoDate;
}

/** The most every agent together may pay in a day, until the person changes it. */
export const DAY_LIMIT_USD = 500;
export const DAY_LIMIT_MAX_USD = 10_000;

/** What agents paid this month, for Settings › Spending. Days are UTC, as the limits count them. */
export interface MoneySpending {
  frozen: boolean;
  limitUsd: number;
  todayUsd: number;
  monthUsd: number;
  /** The first of the month to today, a zero for a day nobody paid. */
  days: Array<{ day: string; usd: number }>;
  today: Array<{ id: Id; botId: Id; botName: string; to: string; usd: number; at: IsoDate; unattended: boolean; approved: boolean }>;
}

export interface MyMoneyView {
  /** Null until the person makes a wallet. */
  address: `0x${string}` | null;
  network: PaymentNetwork;
  balances: { usd: string | null; fees: string | null; error?: string };
  /** Every agent's payments are refused while this is on. */
  frozen: boolean;
  /** The newest first; plans that were never sent are left out. */
  moves: MoneyMove[];
}

/** What one euro is in other money, on `date`, and who says so. */
export interface MoneyRates {
  date: string;
  source: string;
  rates: Record<string, number>;
}
