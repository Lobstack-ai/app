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
