import { describe, expect, it } from 'vitest';
import { McpPool } from '@harness/runtime';
import { connectorSpec, validateConnectorConfig } from './manager.js';
import { endSignIn, needsRefresh, readStoredOAuth, refreshStoredOAuth, type StoredOAuth } from './mcpAuth.js';
import { fieldsForToken, relayOAuth } from './signIn.js';

/*
 * Relay sign-ins (Canva, Google) are renewed through lobstack.ai's refresh
 * route, which holds the client secret. Against a fake relay.
 */

const ORIGIN = 'https://www.lobstack.ai';
const NOW = 1_800_000_000_000;

function stored(over: Partial<StoredOAuth> = {}): StoredOAuth {
  return {
    v: 1,
    via: 'relay',
    relayProvider: 'canva',
    tokens: { access_token: 'canva_old', token_type: 'Bearer', refresh_token: 'canva_r1' },
    expiresAt: NOW + 30_000,
    ...over,
  };
}

function relay(status: number, body: unknown) {
  const calls: Array<{ url: string; body: string }> = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body) });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

describe('relay sign-ins', () => {
  it('remember their provider, so they can be renewed', async () => {
    const f = await fieldsForToken('canva', { access_token: 'a', refresh_token: 'r', expires_in: 14400 });
    expect(readStoredOAuth(f.secrets)?.relayProvider).toBe('canva');
    expect(JSON.parse(relayOAuth({ access_token: 'a' })).relayProvider).toBeUndefined();
  });

  it('keep which QuickBooks company it is through a renewal, locked away with the token', async () => {
    const f = await fieldsForToken('quickbooks', { access_token: 'qb_old', refresh_token: 'qb_r', expires_in: 3600, realm_id: '9130357992', sandbox: true });
    expect(f.config).toEqual({});
    const r = await refreshStoredOAuth(readStoredOAuth(f.secrets)!, { fetch: relay(200, { token: { access_token: 'qb_new', refresh_token: 'qb_r2', expires_in: 3600 } }).fetch, relayOrigin: ORIGIN });
    expect(r.ok && r.oauth).toMatchObject({ company: '9130357992', sandbox: true, tokens: { access_token: 'qb_new', refresh_token: 'qb_r2' } });
    const spec = connectorSpec('quickbooks', {}, { mcpOAuth: JSON.stringify(r.oauth) })!;
    expect(spec.env).toEqual({ LOBSTACK_LOGIN_TOKEN: 'qb_new', LOBSTACK_LOGIN_COMPANY: '9130357992', LOBSTACK_LOGIN_SANDBOX: '1' });
    expect(JSON.stringify(spec.args)).not.toMatch(/qb_new|9130357992/);
    expect(validateConnectorConfig('quickbooks', {}, { mcpOAuth: relayOAuth({ access_token: 'a', expires_in: 3600 }, 'quickbooks') })).toMatch(/which company/);
  });

  it('start our own server for each company that has none, with its tools', async () => {
    for (const kind of ['quickbooks', 'ebay', 'facebook-pages', 'instagram', 'salesforce'] as const) {
      const { secrets } = await fieldsForToken(kind, { access_token: 'a', expires_in: 3600, ...(kind === 'salesforce' ? { instance_url: 'https://acme.my.salesforce.com' } : { realm_id: '9130357992' }) });
      expect(validateConnectorConfig(kind, {}, secrets), kind).toBeNull();
      const pool = await McpPool.connect([connectorSpec(kind, {}, secrets)!], undefined, { timeoutMs: 30_000 });
      try {
        expect(pool.status()[0], kind).toMatchObject({ connected: true });
        expect(pool.tools().length, kind).toBeGreaterThanOrEqual(5);
      } finally {
        await pool.close();
      }
    }
  }, 60_000);

  it('are ended at the company too when somebody disconnects, where it asks for that', async () => {
    const r = relay(200, { ok: true });
    const of = (relayProvider: string): StoredOAuth => stored({ relayProvider, tokens: { access_token: 'a', token_type: 'Bearer', refresh_token: 'the-refresh' } });
    expect(await endSignIn(of('quickbooks'), ORIGIN, r.fetch)).toBe(true);
    expect(r.calls).toEqual([{ url: `${ORIGIN}/api/oauth/quickbooks/revoke`, body: JSON.stringify({ refresh_token: 'the-refresh' }) }]);
    expect(await endSignIn(of('canva'), ORIGIN, r.fetch)).toBe(false);
    expect(await endSignIn(of('ebay'), ORIGIN, (async () => Promise.reject(new Error('down'))) as unknown as typeof fetch)).toBe(false);
    expect(r.calls).toHaveLength(1);
  });

  it('are due for renewal near expiry only when they know their provider', () => {
    expect(needsRefresh(stored(), NOW)).toBe(true);
    expect(needsRefresh(stored({ relayProvider: undefined }), NOW)).toBe(false);
    expect(needsRefresh(stored({ expiresAt: NOW + 3_600_000 }), NOW)).toBe(false);
  });

  it('renew through the relay, keeping the refresh token when none comes back', async () => {
    const r = relay(200, { token: { access_token: 'canva_new', expires_in: 14400 } });
    const out = await refreshStoredOAuth(stored(), { fetch: r.fetch, relayOrigin: ORIGIN, now: () => NOW });
    expect(r.calls[0]!.url).toBe('https://www.lobstack.ai/api/oauth/canva/refresh');
    expect(JSON.parse(r.calls[0]!.body)).toEqual({ refresh_token: 'canva_r1' });
    expect(out.ok).toBe(true);
    expect(out.oauth.tokens.access_token).toBe('canva_new');
    expect(out.oauth.tokens.refresh_token).toBe('canva_r1');
    expect(out.oauth.expiresAt).toBe(NOW + 14_400_000);
  });

  it('store a rotated refresh token', async () => {
    const r = relay(200, { token: { access_token: 'canva_new', refresh_token: 'canva_r2', expires_in: 14400 } });
    const out = await refreshStoredOAuth(stored(), { fetch: r.fetch, relayOrigin: ORIGIN, now: () => NOW });
    expect(out.oauth.tokens.refresh_token).toBe('canva_r2');
  });

  it('end the sign-in when the relay says the refusal is permanent', async () => {
    const r = relay(400, { error: 'invalid_grant', permanent: true });
    const out = await refreshStoredOAuth(stored(), { fetch: r.fetch, relayOrigin: ORIGIN, now: () => NOW });
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.permanent).toBe(true);
    expect(out.oauth.signedOut).toBe(true);
  });

  it('keep the tokens and try again later on a temporary failure', async () => {
    const r = relay(503, { error: 'unavailable', permanent: false });
    const out = await refreshStoredOAuth(stored(), { fetch: r.fetch, relayOrigin: ORIGIN, now: () => NOW });
    expect(out.ok === false && out.permanent).toBe(false);
    expect(out.oauth.signedOut).toBeUndefined();
    expect(out.oauth.tokens.access_token).toBe('canva_old');
  });

  it('cannot be renewed with no relay configured, or when saved before renewal existed', async () => {
    expect((await refreshStoredOAuth(stored(), { relayOrigin: null })).ok).toBe(false);
    const old = await refreshStoredOAuth(stored({ relayProvider: undefined }), { relayOrigin: ORIGIN });
    expect(old.ok).toBe(false);
  });
});
