/**
 * Finding agent-callable paid services: the x402 Bazaar.
 *
 * Coinbase runs the Bazaar's index; every facilitator that supports the
 * extension (Monad's among them) lists the services it settles for. Search is
 * `GET /discovery/search?query=` (checked 2026-12-29: it returns `resources`,
 * each with `resource`, `type` and `accepts`; `network=` keeps the ones that
 * take that network). The ones an agent here can pay are marked and come first.
 */
import { fromAtomic, PAYMENT_NETWORKS } from '@harness/core';

/** The most it gives at once. Asked for more, it answers with an error and no list at all (since 2026-12). */
const MOST = 20;
export const BAZAAR_SEARCH = 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/search';

interface Accept {
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  scheme?: string;
  payTo?: string;
  extra?: { name?: string };
}
interface Resource {
  resource?: string;
  type?: string;
  accepts?: Accept[];
  metadata?: { description?: string; serviceName?: string } | null;
  description?: string;
}

export interface FoundService {
  url: string;
  type: string;
  description: string;
  /** An agent here can pay it: it takes USDC on a network a wallet here is on. */
  payable: boolean;
  prices: string[];
}

const NETWORK_NAMES: Record<string, string> = {
  'eip155:143': 'Monad',
  'eip155:10143': 'Monad testnet',
  'eip155:8453': 'Base',
  'eip155:84532': 'Base Sepolia',
  'eip155:137': 'Polygon',
  'eip155:42161': 'Arbitrum',
  'eip155:43114': 'Avalanche',
};
export const networkName = (id: string | undefined): string => NETWORK_NAMES[id ?? ''] ?? (id?.startsWith('solana:') ? 'Solana' : (id ?? 'another network'));

/** What it costs, when that can be said. A dollar has six decimals on the networks named above and eighteen on some others, so a price from anywhere else would be a guess. */
function price(a: Accept): string | null {
  const raw = a.amount ?? a.maxAmountRequired;
  if (!raw || !/^\d+$/.test(raw) || !(a.network && (a.network in NETWORK_NAMES || a.network.startsWith('solana:')))) return null;
  return `${fromAtomic(BigInt(raw), 6)} ${a.extra?.name?.includes('USD') || !a.extra?.name ? 'USDC' : a.extra.name} on ${networkName(a.network)}${a.scheme === 'upto' ? ' (up to)' : ''}`;
}
const canPay = (a: Accept): boolean => a.scheme === 'exact' && PAYMENT_NETWORKS.some((n) => n.id === a.network && n.usdc.address.toLowerCase() === a.asset?.toLowerCase());

async function ask(query: string, network: string | null, limit: number, f: typeof fetch): Promise<Resource[]> {
  const url = new URL(BAZAAR_SEARCH);
  /* Nothing typed: what is there. It refuses an empty search. */
  if (query.trim()) url.searchParams.set('query', query.trim().slice(0, 200));
  if (network) url.searchParams.set('network', network);
  url.searchParams.set('limit', String(Math.min(MOST, Math.max(1, limit))));
  const res = await f(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`the directory answered ${res.status}`);
  const body = (await res.json()) as { resources?: Resource[]; items?: Resource[] };
  return body.resources ?? body.items ?? [];
}

/** What matches, the ones that can be paid from here first: asked for by network, because the best matches over all are nearly always elsewhere. */
export async function searchBazaar(query: string, opts: { limit?: number; fetchImpl?: typeof fetch } = {}): Promise<FoundService[]> {
  const f = opts.fetchImpl ?? fetch;
  const limit = opts.limit ?? MOST;
  const asked = await Promise.allSettled([...PAYMENT_NETWORKS.map((n) => n.id), null].map((network) => ask(query, network, limit, f)));
  if (asked.every((r) => r.status === 'rejected')) throw (asked.at(-1) as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const found = asked
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((r) => typeof r.resource === 'string' && /^https?:\/\//.test(r.resource) && !seen.has(r.resource) && seen.add(r.resource))
    .map((r): FoundService => {
      const accepts = Array.isArray(r.accepts) ? r.accepts : [];
      /* A price it can be paid at goes first. */
      const prices = [...accepts].sort((a, b) => Number(canPay(b)) - Number(canPay(a))).map(price);
      return {
        url: r.resource!,
        type: r.type ?? 'http',
        description: String(r.metadata?.description ?? r.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
        payable: accepts.some(canPay),
        prices: [...new Set(prices.filter((x): x is string => x !== null))].slice(0, 4),
      };
    });
  return found.sort((a, b) => Number(b.payable) - Number(a.payable));
}
