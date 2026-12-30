import { describe, expect, it, vi } from 'vitest';
import { REST, SearchState, refusal } from './search.js';
import { webSearch } from './web.js';
import type { ToolOutcome } from './outcome.js';

/*
 * Who answers a search, in order, and what each refusal does: falls through
 * to the next provider, never retries, and rests the one that said no.
 * Every provider is a fake `fetch`; nothing here reaches a network.
 */

const RESULTS = { results: [{ title: 'Blue widget', url: 'https://widgets.example/blue', snippet: 'Blue widgets for sale.' }] };
const BRAVE_BODY = { web: { results: [{ title: '<strong>Blue</strong> widget', url: 'https://widgets.example/blue', description: 'Blue &amp; durable widgets.' }] } };
const TAVILY_BODY = { results: [{ title: 'Blue widget', url: 'https://widgets.example/blue', content: 'Blue widgets.' }] };

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
const json = (r: Reply): Response =>
  new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });

/** A fetch that answers per host, and records every call in order. */
function fakeFetch(replies: Partial<Record<'brave' | 'tavily' | 'lobstack', Reply | (() => Reply)>>) {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const who = url.includes('brave') ? 'brave' : url.includes('tavily') ? 'tavily' : 'lobstack';
    calls.push(who);
    if (who === 'brave') expect((init?.headers as Record<string, string>)['x-subscription-token']).toBe('brave-key');
    if (who === 'tavily') expect((init?.headers as Record<string, string>).authorization).toBe('Bearer tvly-key');
    if (who === 'lobstack') expect((init?.headers as Record<string, string>).authorization).toBe('Bearer lsk_key');
    const r = replies[who];
    if (!r) throw new Error(`unexpected call to ${who}`);
    return json(typeof r === 'function' ? r() : r);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const quiet = (): SearchState<ToolOutcome> => new SearchState<ToolOutcome>({ sleep: async () => undefined });
const all = { braveKey: 'brave-key', tavilyKey: 'tvly-key', apiKey: 'lsk_key', gatewayUrl: 'https://www.lobstack.ai/api/gateway/v1/search', braveUrl: 'https://api.search.brave.com/res/v1/web/search', tavilyUrl: 'https://api.tavily.com/search' };
const browseDdg = async (url: string) => ({
  html: '<div><a class="result__a" href="https://widgets.example/blue">Blue widget</a><a class="result__snippet">Blue widgets</a></div>',
  url,
});

describe('provider order', () => {
  it('the person’s Brave key first, and nothing after it when it answers', async () => {
    const f = fakeFetch({ brave: { status: 200, body: BRAVE_BODY } });
    const r = await webSearch('blue widget', 3, { ...all, fetchImpl: f.impl, state: quiet(), browse: browseDdg });
    expect(f.calls).toEqual(['brave']);
    expect(r.text).toContain('1. Blue widget\n   https://widgets.example/blue\n   Blue & durable widgets.');
    expect(r.text).toMatch(/Search provider: Brave Search \(your key\) -- billed by that service to your key\.$/);
    expect(r.meta).toMatchObject({ searchProvider: 'brave', searchCached: false });
  });

  it('then Tavily, then Lobstack, then the browser', async () => {
    const f = fakeFetch({ brave: { status: 401 }, tavily: { status: 432 }, lobstack: { status: 402, body: { error: { message: 'Free credit used', type: 'billing', code: 402, error_code: 'FREE_CREDIT_USED' } } } });
    const browse = vi.fn(browseDdg);
    const r = await webSearch('blue widget', 3, { ...all, fetchImpl: f.impl, state: quiet(), browse });
    expect(f.calls).toEqual(['brave', 'tavily', 'lobstack']);
    expect(browse).toHaveBeenCalledOnce();
    expect(r.isError).toBeFalsy();
    expect(r.meta).toMatchObject({ searchProvider: 'duckduckgo', searchCostUsd: 0 });
    expect(r.text).toMatch(/Search provider: DuckDuckGo in your browser -- no charge\.$/);
  });

  it('Lobstack’s answer carries its price, whatever engine the agent uses', async () => {
    const f = fakeFetch({ lobstack: { status: 200, body: RESULTS, headers: { 'x-lobstack-cost-usd': '0.00500000', 'x-lobstack-cache': 'miss' } } });
    const r = await webSearch('blue widget', 3, { apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, fetchImpl: f.impl, state: quiet() });
    expect(r.text).toMatch(/Search provider: Lobstack search -- \$0\.0050 on your Lobstack credit\.$/);
    expect(r.meta).toMatchObject({ searchProvider: 'lobstack', searchCostUsd: 0.005 });
  });

  it('Lobstack’s search carries the device line it was given, and only Lobstack’s', async () => {
    const sent: Record<string, string | undefined> = {};
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      sent[url.includes('brave') ? 'brave' : 'lobstack'] = (init?.headers as Record<string, string>)['x-lobstack-device'];
      return url.includes('brave') ? json({ status: 401 }) : json({ status: 200, body: RESULTS });
    }) as typeof fetch;
    const device = 'kind=desktop; platform=macos; name=Studio; version=0.11.28';
    await webSearch('blue widget', 3, { braveKey: 'b', braveUrl: all.braveUrl, apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, device, fetchImpl: f, state: quiet() });
    expect(sent).toEqual({ brave: undefined, lobstack: device });
  });

  it('with no key and no sign-in, straight to the browser', async () => {
    const browse = vi.fn(browseDdg);
    const r = await webSearch('blue widget', 3, { state: quiet(), browse });
    expect(browse).toHaveBeenCalledOnce();
    expect(r.meta?.searchProvider).toBe('duckduckgo');
  });
});

describe('each refusal falls through to the next provider, once', () => {
  const cases: Array<[string, Reply]> = [
    ['402 FREE_CREDIT_USED', { status: 402, body: { error: { message: 'x', type: 'billing', code: 402, error_code: 'FREE_CREDIT_USED' } } }],
    ['402 ALLOWANCE_EXHAUSTED', { status: 402, body: { error: { message: 'x', type: 'billing', code: 402, error_code: 'ALLOWANCE_EXHAUSTED' } } }],
    ['402 KEY_CAP_REACHED', { status: 402, body: { error: { message: 'x', type: 'billing', code: 402, error_code: 'KEY_CAP_REACHED' } } }],
    ['429 SEARCH_RATE_LIMITED', { status: 429, body: { error: { message: 'x', type: 'rate', code: 429, error_code: 'SEARCH_RATE_LIMITED' } }, headers: { 'retry-after': '30' } }],
    ['503 SEARCH_UNAVAILABLE', { status: 503, body: { error: 'search not configured', error_code: 'SEARCH_UNAVAILABLE', request_id: 'r' }, headers: { 'retry-after': '600' } }],
    ['503 MANAGED_DISABLED', { status: 503, body: { error: { message: 'x', type: 'unavailable', code: 503, error_code: 'MANAGED_DISABLED' } } }],
    ['503 with the old plain body', { status: 503, body: { error: 'search not configured' } }],
    ['502', { status: 502, body: { error: { message: 'x', type: 'upstream', code: 502 } } }],
    ['504', { status: 504 }],
    ['401', { status: 401, body: { error: { message: 'bad key', type: 'auth', code: 401 } } }],
  ];

  it.each(cases)('%s: Lobstack is asked once, the browser answers, and Lobstack rests', async (_name, reply) => {
    const f = fakeFetch({ lobstack: reply });
    const state = quiet();
    const browse = vi.fn(browseDdg);
    const first = await webSearch('blue widget', 3, { apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, fetchImpl: f.impl, state, browse });
    expect(f.calls).toEqual(['lobstack']);
    expect(first.meta?.searchProvider).toBe('duckduckgo');
    /* Another search straight after: no knock on the door that just said no. */
    await webSearch('red widget', 3, { apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, fetchImpl: f.impl, state, browse });
    expect(f.calls).toEqual(['lobstack']);
    expect(browse).toHaveBeenCalledTimes(2);
  });

  it('a 401 from Lobstack says to sign in again', () => {
    expect(refusal('Lobstack search', 401, new Headers()).restMs).toBe(REST.badKey);
  });

  it('honours Retry-After, and a 400 does not rest anything', () => {
    expect(refusal('Lobstack search', 503, new Headers({ 'retry-after': '600' }), 'SEARCH_UNAVAILABLE').restMs).toBe(600_000);
    expect(refusal('Lobstack search', 429, new Headers({ 'retry-after': '30' }), 'RATE_LIMITED').restMs).toBe(30_000);
    expect(refusal('Lobstack search', 400, new Headers()).restMs).toBe(0);
  });

  it('a network failure falls through too, with no retry', async () => {
    const impl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const r = await webSearch('blue widget', 3, { apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, fetchImpl: impl, state: quiet(), browse: browseDdg });
    expect(impl).toHaveBeenCalledOnce();
    expect(r.meta?.searchProvider).toBe('duckduckgo');
  });

  it('a rest ends', async () => {
    let now = 1_000_000;
    const state = new SearchState<ToolOutcome>({ now: () => now, sleep: async () => undefined });
    state.rest('lobstack', REST.unavailable, 'down');
    expect(state.restingFor('lobstack')).toBe('down');
    now += REST.unavailable + 1;
    expect(state.restingFor('lobstack')).toBeNull();
  });
});

describe('fewer triggers', () => {
  it('the same words within ten minutes are answered from the cache, at no charge', async () => {
    let now = 5_000_000;
    const state = new SearchState<ToolOutcome>({ now: () => now, sleep: async () => undefined });
    const f = fakeFetch({ lobstack: { status: 200, body: RESULTS, headers: { 'x-lobstack-cost-usd': '0.005' } } });
    const opts = { apiKey: 'lsk_key', gatewayUrl: all.gatewayUrl, fetchImpl: f.impl, state };
    await webSearch('Blue  Widget', 3, opts);
    now += 4 * 60_000;
    const again = await webSearch('blue widget', 3, opts);
    expect(f.calls).toEqual(['lobstack']);
    expect(again.meta).toMatchObject({ searchCached: true, searchCostUsd: 0, searchProvider: 'lobstack' });
    expect(again.text).toMatch(/cached, no new charge\.$/);
    now += 7 * 60_000;
    await webSearch('blue widget', 3, opts);
    expect(f.calls).toEqual(['lobstack', 'lobstack']);
  });

  it('runs one search at a time', async () => {
    const state = quiet();
    let inFlight = 0;
    let most = 0;
    const browse = vi.fn(async (url: string) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return browseDdg(url);
    });
    await Promise.all(['blue widget', 'blue widget two', 'blue widget three'].map((q) => webSearch(q, 3, { state, browse })));
    expect(browse).toHaveBeenCalledTimes(3);
    expect(most).toBe(1);
  });

  it('spaces searches to the same engine, with jitter, and not different engines', async () => {
    let now = 0;
    const waits: number[] = [];
    const state = new SearchState<ToolOutcome>({ now: () => now, random: () => 0.5, sleep: async (ms) => { waits.push(ms); now += ms; } });
    await state.space('duckduckgo');
    now += 500;
    await state.space('duckduckgo');
    await state.space('lobstack');
    await state.space('lobstack');
    expect(waits).toEqual([2_500 + 1_000 - 500]);
  });
});
