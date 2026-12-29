/**
 * Finding agent-callable paid services: the x402 Bazaar.
 *
 * Coinbase runs the Bazaar's index; every facilitator that supports the
 * extension (Monad's among them) lists the services it settles for. Search is
 * `GET /discovery/search?query=` (checked 2026-12-29: it returns `resources`,
 * each with `resource`, `type` and `accepts`). Results that accept Monad are
 * marked and put first, because those are the ones a bot here can pay.
 */
import { fromAtomic, MONAD_MAINNET, MONAD_TESTNET, type PaymentNetwork } from '@harness/core';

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
  monad: boolean;
  prices: string[];
}

const NETWORK_NAMES: Record<string, string> = {
  'eip155:143': 'Monad',
  'eip155:10143': 'Monad testnet',
  'eip155:8453': 'Base',
  'eip155:84532': 'Base Sepolia',
  'eip155:137': 'Polygon',
  'eip155:42161': 'Arbitrum',
};

function price(a: Accept): string {
  const raw = a.amount ?? a.maxAmountRequired;
  const where = NETWORK_NAMES[a.network ?? ''] ?? (a.network?.startsWith('solana:') ? 'Solana' : a.network ?? '?');
  if (!raw || !/^\d+$/.test(raw)) return `${a.scheme ?? '?'} on ${where}`;
  // USDC everywhere the Bazaar lists so far; six decimals.
  return `${fromAtomic(BigInt(raw), 6)} ${a.extra?.name?.includes('USD') || !a.extra?.name ? 'USDC' : a.extra.name} on ${where}${a.scheme === 'upto' ? ' (up to)' : ''}`;
}

export async function searchBazaar(query: string, opts: { limit?: number; fetchImpl?: typeof fetch; network?: PaymentNetwork } = {}): Promise<FoundService[]> {
  const f = opts.fetchImpl ?? fetch;
  const url = new URL(BAZAAR_SEARCH);
  /* Nothing typed: what is there. It refuses an empty search. */
  if (query.trim()) url.searchParams.set('query', query.trim().slice(0, 200));
  url.searchParams.set('limit', String(Math.min(MOST, Math.max(1, opts.limit ?? MOST))));
  const res = await f(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`the directory answered ${res.status}`);
  const body = (await res.json()) as { resources?: Resource[]; items?: Resource[] };
  const list = body.resources ?? body.items ?? [];
  const monadIds = new Set([MONAD_MAINNET.id, MONAD_TESTNET.id]);
  const found = list
    .filter((r) => typeof r.resource === 'string' && /^https?:\/\//.test(r.resource))
    .map((r) => {
      const accepts = Array.isArray(r.accepts) ? r.accepts : [];
      return {
        url: r.resource!,
        type: r.type ?? 'http',
        description: String(r.metadata?.description ?? r.description ?? '').slice(0, 200),
        monad: accepts.some((a) => monadIds.has(a.network ?? '')),
        prices: [...new Set(accepts.map(price))].slice(0, 4),
      };
    });
  return found.sort((a, b) => Number(b.monad) - Number(a.monad));
}
