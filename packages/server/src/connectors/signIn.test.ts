import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { oauthConfirmCode } from '@harness/core';
import { RelaySignIn, fieldsForToken, linearAuthorization, openBrowserSignIn, relayOrigin, type SignInOutcome } from './signIn.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Advance fake time by `ms`, in steps, letting each tick's promises settle. */
async function flush(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 50) await vi.advanceTimersByTimeAsync(50);
}

describe('one-click sign-in through the relay', () => {
  it('opens the page with only the claim’s hash, and polls with the claim', async () => {
    vi.useFakeTimers();
    const polled: string[] = [];
    const relay = new RelaySignIn({
      relay: 'https://relay.test',
      pollMs: 100,
      fetch: (async (_url: string, init?: RequestInit) => {
        polled.push(JSON.parse(String(init?.body)).claim);
        return json({ status: 'pending' });
      }) as typeof fetch,
    });
    const started = relay.start('github', () => undefined);
    await flush(100);
    const hash = new URL(started.url).searchParams.get('claim')!;
    expect(started.url.startsWith('https://relay.test/api/oauth/github/start?claim=')).toBe(true);
    // The URL carries the hash; the poll carries the claim that hashes to it.
    expect(polled.length).toBeGreaterThan(0);
    expect(polled[0]).not.toBe(hash);
    expect(createHash('sha256').update(polled[0]!).digest('hex')).toBe(hash);
    // The code on the page is derived from the hash, so both screens agree.
    expect(started.code).toBe(oauthConfirmCode(hash));
    relay.cancel(started.claimId);
    vi.useRealTimers();
  });

  it('reports the token once, then stops asking', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const relay = new RelaySignIn({
      relay: 'https://relay.test',
      pollMs: 100,
      fetch: (async () => {
        calls += 1;
        return calls < 3 ? json({ status: 'pending' }) : json({ status: 'ready', token: { access_token: 'tok' } });
      }) as typeof fetch,
    });
    const outcomes: SignInOutcome[] = [];
    relay.start('notion', (o) => void outcomes.push(o));
    await flush(500);
    expect(outcomes).toEqual([{ status: 'ready', token: { access_token: 'tok' } }]);
    const after = calls;
    await flush(1000);
    expect(calls).toBe(after);
    vi.useRealTimers();
  });

  it('gives up at the deadline, and keeps going through a network blip', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const relay = new RelaySignIn({
      relay: 'https://relay.test',
      pollMs: 100,
      ttlMs: 1000,
      fetch: (async () => {
        calls += 1;
        if (calls === 1) throw new Error('ECONNRESET');
        return json({ status: 'pending' });
      }) as typeof fetch,
    });
    const outcomes: SignInOutcome[] = [];
    relay.start('slack', (o) => void outcomes.push(o));
    await flush(400);
    expect(calls).toBeGreaterThan(1);
    expect(outcomes).toEqual([]);
    await flush(1000);
    expect(outcomes).toEqual([{ status: 'expired' }]);
    vi.useRealTimers();
  });

  it('stops polling when cancelled, and never reports', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const relay = new RelaySignIn({
      relay: 'https://relay.test',
      pollMs: 100,
      fetch: (async () => {
        calls += 1;
        return json({ status: 'pending' });
      }) as typeof fetch,
    });
    const outcomes: SignInOutcome[] = [];
    const s = relay.start('linear', (o) => void outcomes.push(o));
    expect(relay.cancel(s.claimId)).toBe(true);
    await flush(1000);
    expect(calls).toBe(0);
    expect(outcomes).toEqual([]);
    vi.useRealTimers();
  });

  it('offers only providers it knows, and nothing when the relay is down', async () => {
    const up = new RelaySignIn({
      relay: 'https://relay.test',
      fetch: (async () => json({ providers: ['github', 'linear', 'myspace'] })) as typeof fetch,
    });
    expect(await up.providers()).toEqual(['github', 'linear']);
    const down = new RelaySignIn({
      relay: 'https://relay.test',
      fetch: (async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    expect(await down.providers()).toEqual([]);
    expect(await new RelaySignIn({ relay: null }).providers()).toEqual([]);
  });

  it('keeps QuickBooks off though its keys are in, until books can’t reach an AI company without an agreement', async () => {
    const at = () => new RelaySignIn({ relay: 'https://relay.test', fetch: (async () => new Response(JSON.stringify({ providers: ['gmail', 'quickbooks', 'salesforce'] }), { headers: { 'content-type': 'application/json' } })) as typeof fetch });
    expect(await at().providers()).toEqual(['gmail', 'salesforce']);
    vi.stubEnv('LOBSTACK_TRY', 'quickbooks');
    expect(await at().providers()).toEqual(['gmail', 'quickbooks', 'salesforce']);
    vi.unstubAllEnvs();
  });

  it('accepts an https relay, or plain http only on this machine', () => {
    expect(relayOrigin('https://www.lobstack.ai', '')).toBe('https://www.lobstack.ai');
    expect(relayOrigin('https://www.lobstack.ai', 'http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
    expect(relayOrigin('https://www.lobstack.ai', 'http://evil.example')).toBeNull();
  });
});

describe('a token becomes connector fields', () => {
  it('fills GitHub’s owner from whose token it is', async () => {
    const f = await fieldsForToken('github', { access_token: 'gho_x' }, (async () => json({ login: 'dan' })) as typeof fetch);
    expect(f).toEqual({ config: { owner: 'dan' }, secrets: { token: 'gho_x' } });
  });

  it('keeps Slack’s workspace, and Notion and Linear as API keys', async () => {
    expect(await fieldsForToken('slack', { access_token: 'xoxb', team_id: 'T1' })).toEqual({
      config: { teamId: 'T1' },
      secrets: { botToken: 'xoxb' },
    });
    expect((await fieldsForToken('notion', { access_token: 'ntn' })).secrets).toEqual({ apiKey: 'ntn' });
    expect((await fieldsForToken('linear', { access_token: 'lin_oauth_1' })).secrets).toEqual({ apiKey: 'lin_oauth_1' });
  });

  it('sends Linear’s OAuth token as Bearer and a personal key bare', () => {
    expect(linearAuthorization('lin_oauth_abc')).toBe('Bearer lin_oauth_abc');
    expect(linearAuthorization('lin_api_abc')).toBe('lin_api_abc');
    expect(linearAuthorization('Bearer lin_oauth_abc')).toBe('Bearer lin_oauth_abc');
  });
});

describe('the browser sign-in window', () => {
  /* Chromium locks a profile. A bot mid-run holds it, and the error it prints
     means nothing to a person; this says what to do instead. */
  it('explains a profile that is already open', async () => {
    const result = await new Promise<{ ok: boolean; detail: string }>((resolve) =>
      openBrowserSignIn(
        { command: process.execPath, args: ['-e', 'process.stderr.write("ProcessSingleton: profile in use"); process.exit(1)', '--'] },
        'c1:b1',
        'app.example.com/login',
        (ok, detail) => resolve({ ok, detail }),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/browser is open right now/);
  });

  it('passes the address as the sign-in target, and allows one window per profile', async () => {
    let seen = '';
    const done = new Promise<void>((resolve) =>
      openBrowserSignIn(
        { command: process.execPath, args: ['-e', 'setTimeout(() => { process.stderr.write(process.argv.at(-1)); process.exit(0) }, 200)', '--'] },
        'c1:b2',
        'app.example.com/login',
        (ok) => {
          seen = String(ok);
          resolve();
        },
      ),
    );
    expect(() => openBrowserSignIn({ command: process.execPath, args: [] }, 'c1:b2', 'x.com', () => undefined)).toThrow(/already open/);
    await done;
    expect(seen).toBe('true');
    expect(() => openBrowserSignIn({ command: process.execPath, args: [] }, 'c1:b3', 'javascript:alert(1)', () => undefined)).toThrow(/web address/);
  });
});
