/**
 * Where `web_search` gets its answers, in order, and how it avoids looking
 * like a flood.
 *
 * THE ORDER (Brandon, 2026-10-20)
 *
 *   1. The person's own search key, when they saved one: Brave Search, then
 *      Tavily. Their key, their bill, nobody else's limits.
 *   2. The Lobstack API's search, whenever the person is signed in to Lobstack,
 *      whatever engine the agent thinks with. Metered to their Lobstack credit.
 *   3. Last, the agent's own browser on DuckDuckGo, then Bing (web.ts). The
 *      only one a site can ask to prove it is a person -- see humanCheck.ts.
 *
 * Every API failure is a reason to try the next one, never to try the same one
 * again: there are no retries in here at all. A refusal that will not change in
 * the next minute (no credit, no key, rate limited, not configured) also rests
 * that provider for a while, so a bot searching twenty things does not knock
 * twenty times on a door that said no.
 *
 * Nothing here logs a key, and nothing puts one in a message. A query is not
 * logged either.
 */

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export type ApiProviderId = 'brave' | 'tavily' | 'lobstack';
/** Who served a search, as it is recorded on the result. */
export type SearchProviderId = ApiProviderId | 'duckduckgo' | 'bing' | 'browser';

export const PROVIDER_LABEL: Record<SearchProviderId, string> = {
  brave: 'Brave Search (your key)',
  tavily: 'Tavily (your key)',
  lobstack: 'Lobstack search',
  duckduckgo: 'DuckDuckGo in your browser',
  bing: 'Bing in your browser',
  browser: 'a results page in your browser',
};

export type ProviderAnswer =
  | { ok: true; results: SearchResult[]; costUsd?: number | null; /** The Gateway answered from its own cache. */ cacheHit?: boolean }
  | {
      ok: false;
      /** Safe to show: never carries a key or the query. */
      reason: string;
      /** Leave this provider alone for this long. 0: try it again next time. */
      restMs: number;
    };

export const DEFAULT_BRAVE_URL = 'https://api.search.brave.com/res/v1/web/search';
export const DEFAULT_TAVILY_URL = 'https://api.tavily.com/search';
const API_TIMEOUT_MS = 15_000;

const MINUTE = 60_000;
/** How long a provider rests after each kind of refusal. */
export const REST = {
  /** The key was refused: it will not start working on its own. */
  badKey: 30 * MINUTE,
  /** Out of credit or over a plan limit. */
  noCredit: 15 * MINUTE,
  /** Not configured, or down for maintenance. */
  unavailable: 10 * MINUTE,
  /** Rate limited with no Retry-After. */
  rateLimited: 2 * MINUTE,
  /** A network error, a timeout, a 5xx. */
  transient: 2 * MINUTE,
} as const;

/* ------------------------------------------------------------------ */
/* Reading a refusal                                                   */
/* ------------------------------------------------------------------ */

/** Gateway error codes that mean "not from this provider for a while". */
const UNAVAILABLE_CODES = new Set([
  'SEARCH_UNAVAILABLE',
  'SEARCH_NOT_CONFIGURED',
  'MANAGED_DISABLED',
  'FREE_MANAGED_DISABLED',
  'GUARD_UNAVAILABLE',
  'SERVICE_UNAVAILABLE',
]);
const RATE_CODES = new Set(['RATE_LIMITED', 'SEARCH_RATE_LIMITED', 'SPEND_IN_FLIGHT']);
const CREDIT_CODES = new Set([
  'FREE_CREDIT_USED',
  'INSUFFICIENT_CREDIT',
  'INSUFFICIENT_ALLOWANCE',
  'ALLOWANCE_EXHAUSTED',
  'KEY_CAP_REACHED',
  'PERSON_CAP_REACHED',
  'CLIENT_BUDGET_EXHAUSTED',
  'QUOTA_EXCEEDED',
  'BUDGET_EXCEEDED',
  'SPEND_CAP_REACHED',
  'PAYMENT_REQUIRED',
]);

function retryAfterMs(headers: Headers): number | null {
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, REST.noCredit);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.min(Math.max(0, at - Date.now()), REST.noCredit) : null;
}

/** The `error_code` and message out of a Gateway error body, in either of its shapes. */
export function gatewayError(body: unknown): { code: string | null; message: string | null } {
  if (!body || typeof body !== 'object') return { code: null, message: null };
  const err = (body as { error?: unknown; error_code?: unknown }).error;
  const top = (body as { error_code?: unknown }).error_code;
  if (typeof err === 'string') return { code: typeof top === 'string' ? top : null, message: err };
  if (err && typeof err === 'object') {
    const e = err as { error_code?: unknown; message?: unknown };
    return {
      code: typeof e.error_code === 'string' ? e.error_code : typeof top === 'string' ? top : null,
      message: typeof e.message === 'string' ? e.message : null,
    };
  }
  return { code: typeof top === 'string' ? top : null, message: null };
}

/**
 * Why a provider said no, and how long to leave it alone. One table for all
 * three APIs, because they say no in the same few ways.
 */
export function refusal(name: string, status: number, headers: Headers, code: string | null = null): ProviderAnswer & { ok: false } {
  const said = `${name} answered ${status}${code ? ` (${code})` : ''}`;
  if (code && CREDIT_CODES.has(code)) return { ok: false, reason: `${said}: no search credit left`, restMs: REST.noCredit };
  if (code && UNAVAILABLE_CODES.has(code)) return { ok: false, reason: `${said}: search is unavailable`, restMs: retryAfterMs(headers) ?? REST.unavailable };
  if (code && RATE_CODES.has(code)) return { ok: false, reason: `${said}: too many searches`, restMs: retryAfterMs(headers) ?? REST.rateLimited };
  if (status === 401 || status === 403) return { ok: false, reason: `${said}: the key was refused`, restMs: REST.badKey };
  /* Tavily says 432 and 433 for "over your plan"; 402 is everybody's "pay first". */
  if (status === 402 || status === 432 || status === 433) return { ok: false, reason: `${said}: no search credit left`, restMs: REST.noCredit };
  if (status === 429) return { ok: false, reason: `${said}: too many searches`, restMs: retryAfterMs(headers) ?? REST.rateLimited };
  if (status === 503) return { ok: false, reason: `${said}: search is unavailable`, restMs: retryAfterMs(headers) ?? REST.unavailable };
  if (status >= 500) return { ok: false, reason: `${said}: an error of its own`, restMs: REST.transient };
  if (code) return { ok: false, reason: said, restMs: REST.transient };
  /* A 400 is about this query, not about the provider: try the next one, and this one next time. */
  return { ok: false, reason: said, restMs: 0 };
}

function unreachable(name: string, error: unknown): ProviderAnswer & { ok: false } {
  const e = error as Error;
  const why = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'took too long' : 'could not be reached';
  return { ok: false, reason: `${name} ${why}`, restMs: REST.transient };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* The providers                                                       */
/* ------------------------------------------------------------------ */

export interface ProviderCall {
  query: string;
  count: number;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };

/** Brave's snippets carry `<strong>` around the matched words; Tavily's do not. */
function plain(text: unknown): string {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (w, c: string) => {
      const named = ENTITIES[c.toLowerCase()];
      if (named) return named;
      if (c[0] === '#') {
        const n = c[1] === 'x' || c[1] === 'X' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : w;
      }
      return w;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function toResults(list: unknown, snippetKey: string, count: number): SearchResult[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((r) => r as Record<string, unknown>)
    .filter((r) => typeof r.url === 'string' && /^https?:\/\//i.test(r.url as string))
    .map((r) => ({ title: plain(r.title) || String(r.url), url: String(r.url), snippet: plain(r[snippetKey]) }))
    .slice(0, count);
}

/** Brave Search API: GET, the key in `X-Subscription-Token`. */
export async function braveSearch(call: ProviderCall & { apiKey: string; url?: string | undefined }): Promise<ProviderAnswer> {
  const f = call.fetchImpl ?? fetch;
  const target = new URL(call.url ?? DEFAULT_BRAVE_URL);
  target.searchParams.set('q', call.query);
  target.searchParams.set('count', String(call.count));
  try {
    const res = await f(target, {
      headers: { accept: 'application/json', 'x-subscription-token': call.apiKey },
      signal: AbortSignal.timeout(call.timeoutMs ?? API_TIMEOUT_MS),
    });
    if (!res.ok) return refusal('Brave Search', res.status, res.headers);
    const body = (await readJson(res)) as { web?: { results?: unknown } } | null;
    return { ok: true, results: toResults(body?.web?.results, 'description', call.count) };
  } catch (error) {
    return unreachable('Brave Search', error);
  }
}

/** Tavily: POST, the key as a Bearer token. */
export async function tavilySearch(call: ProviderCall & { apiKey: string; url?: string | undefined }): Promise<ProviderAnswer> {
  const f = call.fetchImpl ?? fetch;
  try {
    const res = await f(call.url ?? DEFAULT_TAVILY_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${call.apiKey}` },
      body: JSON.stringify({ query: call.query, max_results: call.count, search_depth: 'basic' }),
      signal: AbortSignal.timeout(call.timeoutMs ?? API_TIMEOUT_MS),
    });
    if (!res.ok) return refusal('Tavily', res.status, res.headers);
    const body = (await readJson(res)) as { results?: unknown } | null;
    return { ok: true, results: toResults(body?.results, 'content', call.count) };
  } catch (error) {
    return unreachable('Tavily', error);
  }
}

function sameSite(a: string, b: string): boolean {
  const base = (h: string): string => h.split('.').slice(-2).join('.');
  return a === b || base(a) === base(b);
}

/**
 * The Lobstack API's search: POST `{query, count}` with the Lobstack key,
 * answered with `{query, results: [{title, url, snippet}]}` and the price in
 * `x-lobstack-cost-usd`. A same-site redirect (lobstack.ai to www) keeps the
 * key; any other is refused, so the key never leaves Lobstack's own hosts.
 */
export async function lobstackSearch(call: ProviderCall & { apiKey: string; url: string; device?: string | undefined }): Promise<ProviderAnswer> {
  const f = call.fetchImpl ?? fetch;
  let target = call.url;
  const init: RequestInit = {
    method: 'POST',
    headers: {
      authorization: `Bearer ${call.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
      // Never a line break into a header (server device.ts cleans it; this does not trust that).
      ...(call.device && !/[\r\n]/.test(call.device) ? { 'x-lobstack-device': call.device } : {}),
    },
    /* The route takes 1 to 400 characters. */
    body: JSON.stringify({ query: call.query.slice(0, 400), count: call.count }),
    signal: AbortSignal.timeout(call.timeoutMs ?? API_TIMEOUT_MS),
    redirect: 'manual',
  };
  try {
    for (let hop = 0; hop <= 3; hop += 1) {
      const res = await f(target, init);
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return { ok: false, reason: `Lobstack search answered ${res.status}`, restMs: REST.transient };
        const next = new URL(location, target);
        if (!sameSite(new URL(target).hostname, next.hostname)) {
          return { ok: false, reason: 'Lobstack search redirected off its own site', restMs: REST.unavailable };
        }
        target = next.toString();
        continue;
      }
      if (!res.ok) {
        const { code } = gatewayError(await readJson(res));
        const no = refusal('Lobstack search', res.status, res.headers, code);
        /* 401: the key in the vault no longer signs anybody in. Said so the person knows the fix. */
        return res.status === 401 ? { ...no, reason: `${no.reason} -- sign in to Lobstack again in Settings` } : no;
      }
      const body = (await readJson(res)) as { results?: unknown } | null;
      const cost = Number.parseFloat(res.headers.get('x-lobstack-cost-usd') ?? '');
      return {
        ok: true,
        results: toResults(body?.results, 'snippet', call.count),
        costUsd: Number.isFinite(cost) ? cost : null,
        cacheHit: (res.headers.get('x-lobstack-cache') ?? '').toLowerCase() === 'hit',
      };
    }
    return { ok: false, reason: 'Lobstack search redirected too many times', restMs: REST.transient };
  } catch (error) {
    return unreachable('Lobstack search', error);
  }
}

/* ------------------------------------------------------------------ */
/* Fewer triggers: one at a time, spaced, and remembered               */
/* ------------------------------------------------------------------ */

export interface SearchStateOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** 0 to 1. Injected so a test can pin the jitter. */
  random?: () => number;
  cacheTtlMs?: number;
}

/** How long one cached answer is reused. */
export const SEARCH_CACHE_TTL_MS = 10 * MINUTE;
const CACHE_MAX = 100;

/**
 * The least time between two searches to the same engine, plus up to `jitter`
 * more. A results page loaded by a browser twice in one second is the pattern
 * the bot checks look for; Brave's free plan allows one call a second.
 */
export const ENGINE_SPACING: Partial<Record<SearchProviderId, { minMs: number; jitterMs: number }>> = {
  duckduckgo: { minMs: 2_500, jitterMs: 2_000 },
  bing: { minMs: 2_500, jitterMs: 2_000 },
  browser: { minMs: 2_500, jitterMs: 2_000 },
  brave: { minMs: 1_100, jitterMs: 300 },
};

export interface CachedSearch<T> {
  value: T;
  at: number;
}

/**
 * Per agent: the browser server is one process per agent's session, so one of
 * these lives in each and nothing is shared between agents.
 */
export class SearchState<T = unknown> {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly ttl: number;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly last = new Map<SearchProviderId, number>();
  private readonly resting = new Map<ApiProviderId, { until: number; reason: string }>();
  private readonly cache = new Map<string, CachedSearch<T>>();

  constructor(opts: SearchStateOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
    this.ttl = opts.cacheTtlMs ?? SEARCH_CACHE_TTL_MS;
  }

  /** One search at a time: each waits for the one before it, whatever that one did. */
  serial<R>(fn: () => Promise<R>): Promise<R> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Wait, if this engine was asked too recently. Returns how long it waited. */
  async space(engine: SearchProviderId): Promise<number> {
    const rule = ENGINE_SPACING[engine];
    const prev = this.last.get(engine);
    let waited = 0;
    if (rule && prev !== undefined) {
      const gap = rule.minMs + Math.round(this.random() * rule.jitterMs);
      waited = Math.max(0, prev + gap - this.now());
      if (waited > 0) await this.sleep(waited);
    }
    this.last.set(engine, this.now());
    return waited;
  }

  rest(provider: ApiProviderId, ms: number, reason: string): void {
    if (ms > 0) this.resting.set(provider, { until: this.now() + ms, reason });
  }

  /** Why a provider is resting, or null when it may be asked. */
  restingFor(provider: ApiProviderId): string | null {
    const r = this.resting.get(provider);
    if (!r) return null;
    if (r.until <= this.now()) {
      this.resting.delete(provider);
      return null;
    }
    return r.reason;
  }

  static key(query: string, count: number): string {
    return `${count}\n${query.trim().replace(/\s+/g, ' ').toLowerCase()}`;
  }

  cached(query: string, count: number): CachedSearch<T> | null {
    const key = SearchState.key(query, count);
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (this.now() - hit.at > this.ttl) {
      this.cache.delete(key);
      return null;
    }
    return hit;
  }

  remember(query: string, count: number, value: T): void {
    const key = SearchState.key(query, count);
    this.cache.delete(key);
    this.cache.set(key, { value, at: this.now() });
    while (this.cache.size > CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
