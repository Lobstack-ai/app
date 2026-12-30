import { describe, expect, it } from 'vitest';
import type { Paste } from '@harness/runtime';
import { huggingFaceLogin } from './huggingface.js';
import { openRouterLogin } from './openrouter.js';
import { pageAnswer } from './pageLogin.js';

const said = (page: string, name: string): string => new URL(page).searchParams.get(name)!;

describe('logging in on a cloud computer, with the browser somewhere else', () => {
  it('OpenRouter sends its answer to the computer’s own address, and it is used once', async () => {
    let page = '';
    let asked: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      asked = JSON.parse(String(init.body)) as Record<string, unknown>;
      return Response.json({ key: 'sk-or-v1-test-key' });
    }) as unknown as typeof fetch;
    const key = openRouterLogin({ signal: new AbortController().signal, fetchImpl, away: { through: 'https://quiet-otter-1.lobstack.cloud/oauth/mcp/callback' }, onUrl: (u, paste) => {
      page = u;
      expect(paste).toBeUndefined();
    } });
    expect(said(page, 'callback_url')).toBe('https://quiet-otter-1.lobstack.cloud/oauth/mcp/callback');
    const state = said(page, 'state');
    expect(pageAnswer(new URLSearchParams({ code: 'c', state: 'someone-else' }))).toBeNull();
    expect(pageAnswer(new URLSearchParams({ code: 'c1', state }))?.status).toBe(200);
    expect(await key).toBe('sk-or-v1-test-key');
    expect(asked.code).toBe('c1');
    expect(pageAnswer(new URLSearchParams({ code: 'c2', state }))).toBeNull();
  });

  it('Hugging Face: the address the browser ended on is pasted, and only its own', async () => {
    let paste: Paste | undefined;
    let page = '';
    const opened = new Promise<void>((resolve) => {
      void huggingFaceLogin({ signal: new AbortController().signal, now: () => 0, away: true, fetchImpl: (async () => Response.json({ access_token: 'hf_test', expires_in: 60 })) as unknown as typeof fetch, onUrl: (u, p) => {
        page = u;
        paste = p;
        resolve();
      } }).then((got) => void (key = got.key));
    });
    let key = '';
    await opened;
    expect(paste?.what).toBe('address');
    const back = said(page, 'redirect_uri');
    await expect(paste!.send(`${back}?code=x&state=wrong`)).rejects.toThrow('Start again');
    await paste!.send(`${back}?code=x&state=${said(page, 'state')}`);
    for (let i = 0; i < 100 && !key; i++) await new Promise((r) => setTimeout(r, 10));
    expect(key).toBe('hf_test');
  });
});
