import type { Connector, ConnectorCatalogEntry } from '@harness/core';

/*
 * Markets shows only what an account you connect sends. No price here is ever
 * made up: without an account there are names and no numbers.
 */

export type Kind = 'Crypto' | 'Stocks' | 'Metals';
export interface Listed {
  s: string;
  n: string;
  k: Kind;
}
const row = (s: string, n: string, k: Kind): Listed => ({ s, n, k });
export const LISTED: readonly Listed[] = [
  row('BTC', 'Bitcoin', 'Crypto'),
  row('ETH', 'Ethereum', 'Crypto'),
  row('SOL', 'Solana', 'Crypto'),
  row('MON', 'Monad', 'Crypto'),
  row('LINK', 'Chainlink', 'Crypto'),
  row('DOGE', 'Dogecoin', 'Crypto'),
  row('NVDA', 'NVIDIA', 'Stocks'),
  row('AMD', 'AMD', 'Stocks'),
  row('AAPL', 'Apple', 'Stocks'),
  row('MSFT', 'Microsoft', 'Stocks'),
  row('TSLA', 'Tesla', 'Stocks'),
  row('SPY', 'S&P 500 fund', 'Stocks'),
  row('XAU', 'Gold, one ounce', 'Metals'),
  row('XAG', 'Silver, one ounce', 'Metals'),
];
const FIRST = ['BTC', 'ETH', 'SOL', 'MON', 'NVDA', 'AMD', 'AAPL', 'SPY', 'XAU'];

export interface Broker {
  name: string;
  /** The design's mark, or none where the design draws its own. */
  mark: string;
  kinds: readonly Kind[];
  what: string;
  /** The app that connects to it, when there is one. */
  app?: string;
}
export const BROKERS: readonly Broker[] = [
  { name: 'Kraken', mark: 'kraken', kinds: ['Crypto'], what: 'Crypto' },
  { name: 'Alpaca', mark: '', kinds: ['Stocks', 'Crypto'], what: 'Stocks, funds and crypto' },
  { name: 'Robinhood', mark: 'robinhood', kinds: ['Stocks', 'Crypto'], what: 'Stocks and crypto', app: 'robinhood' },
  { name: 'Interactive Brokers', mark: 'ibkr', kinds: ['Stocks', 'Metals'], what: 'Stocks and metals worldwide' },
  { name: 'Coinbase', mark: 'coinbase', kinds: ['Crypto'], what: 'Crypto', app: 'coinbase' },
];

/** What connecting it would be, today. `ready`: its own sign-in, for reading. `not`: it can't be, and why. */
export function connecting(b: Broker, catalog: readonly ConnectorCatalogEntry[]): { can: 'ready'; kind: string } | { can: 'not'; why: string } {
  const entry = b.app ? catalog.find((e) => e.kind === b.app) : undefined;
  if (!entry) return { can: 'not', why: `Lobstack can’t connect to ${b.name} yet. This is where it will be when it can` };
  if (entry.status !== 'available') return { can: 'not', why: entry.pendingNote ?? `Lobstack can’t connect to ${b.name} yet` };
  return { can: 'ready', kind: entry.kind };
}
export const accountsOf = (connectors: readonly Connector[]): Array<{ broker: Broker; connector: Connector }> => BROKERS.flatMap((broker) => connectors.filter((c) => broker.app === c.kind).map((connector) => ({ broker, connector })));

const KEY = 'harness.marketsList';
export function readList(): string[] {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    if (Array.isArray(raw)) return raw.filter((s): s is string => LISTED.some((l) => l.s === s));
  } catch {
    // Not saved, or not ours: the first list.
  }
  return [...FIRST];
}
export function saveList(list: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // It lasts as long as the window does.
  }
}
/** By symbol or name. */
export const findListed = (q: string): Listed[] => {
  const words = q.trim().toLowerCase();
  return words ? LISTED.filter((l) => `${l.s} ${l.n}`.toLowerCase().includes(words)) : [];
};
