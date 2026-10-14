import { describe, expect, it } from 'vitest';
import { fetchLobstackBalance } from './lobstackBalance.js';

function fake(status: number, body: unknown): { f: typeof fetch; asked: { url: string; auth: string | null }[] } {
  const asked: { url: string; auth: string | null }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    asked.push({ url, auth: new Headers(init?.headers).get('authorization') });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, asked };
}

describe('the Lobstack balance', () => {
  it('reads the credit block of /api/v1/usage with the account’s key', async () => {
    const { f, asked } = fake(200, {
      summary: {},
      credit: {
        weekly: null,
        welcome: null,
        included: { provider_usd: 30, used_provider_usd: 30, resets_at: '2026-11-01T00:00:00.000Z' },
        purchased: { remaining_usd: 12.5 },
        top_ups: true,
      },
    });
    const b = await fetchLobstackBalance({ baseUrl: 'https://www.lobstack.ai/', apiKey: 'lsk_test' }, f);
    expect(asked).toEqual([{ url: 'https://www.lobstack.ai/api/v1/usage?range=1d', auth: 'Bearer lsk_test' }]);
    expect(b).toEqual({
      welcome: null,
      weekly: null,
      included: { usd: 30, usedUsd: 30, resetsAt: '2026-11-01T00:00:00.000Z' },
      creditUsd: 12.5,
      topUps: true,
    });
  });

  it('is null, not zeros, with no key, a key without usage:read, or a Gateway that failed', async () => {
    const ok = fake(200, { credit: null });
    expect(await fetchLobstackBalance({ baseUrl: '', apiKey: '' }, ok.f)).toBeNull();
    expect(ok.asked).toEqual([]);
    expect(await fetchLobstackBalance({ baseUrl: '', apiKey: 'k' }, fake(403, {}).f)).toBeNull();
    expect(await fetchLobstackBalance({ baseUrl: '', apiKey: 'k' }, fake(500, {}).f)).toBeNull();
    const boom = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchLobstackBalance({ baseUrl: '', apiKey: 'k' }, boom)).toBeNull();
  });
});
