import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { openStore, type Store } from '@harness/store';
import { McpPool } from '@harness/runtime';
import type { Connector, EventName } from '@harness/core';
import { EventBus } from '../bus.js';
import { loadConfig } from '../config.js';
import { createHttpServer } from '../httpServer.js';
import { createLogger, log, setLogger } from '../logger.js';
import { dispatch, type RpcDeps } from '../rpc.js';
import { forgetSecretsForRedaction, memoryVault, type SecretVault } from '../vault.js';
import { CONNECTOR_CATALOG } from './catalog.js';
import { ConnectorManager } from './manager.js';
import {
  MCP_CALLBACK_PATH,
  MCP_OAUTH_KEY,
  McpSignIn,
  callbackHtml,
  clientDocument,
  readStoredOAuth,
  refreshStoredOAuth,
  scopeProblem,
  writeStoredOAuth,
  type StoredOAuth,
} from './mcpAuth.js';

/*
 * STANDARD MCP SIGN-IN, END TO END, WITH NOTHING MOCKED BUT THE VENDOR.
 *
 * One small HTTP server on 127.0.0.1 plays a hosted MCP vendor: it is the MCP
 * server (a real SDK server, refusing any request without a bearer token it
 * issued), its protected-resource metadata, and its authorization server
 * (discovery, dynamic client registration, an authorize endpoint that
 * consents at once, and a token endpoint that checks PKCE and rotates
 * refresh tokens).
 *
 * It answers AS `https://mcp.linear.app`, through a fetch that rewrites that
 * origin to the fake -- so the daemon runs its real catalogue entry, its
 * real recipe and its real callback route, and the only thing that is not
 * Linear is Linear.
 */

const PUBLIC = 'https://mcp.linear.app';

interface Fake {
  base: string;
  server: Server;
  registrations: Array<Record<string, unknown>>;
  authorizeParams: URLSearchParams[];
  refreshGrants: number;
  accessTokens: Set<string>;
  refreshTokens: Set<string>;
  lastAccess: string;
  /** Refuse every refresh token from now on, as a revoked grant would. */
  revoke(): void;
  /**
   * What the token endpoint says it granted. Unset: the scope the authorize
   * request asked for, as a well-behaved server says. `null`: say nothing.
   */
  grantScope?: string | null;
  /** What a renewal says it granted. Unset: nothing. */
  refreshScope?: string;
  /** Reads a client's description at an address (a client ID metadata document). */
  readsDocuments?: boolean;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => resolve(body));
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

async function startFake(publicBase = PUBLIC): Promise<Fake> {
  const codes = new Map<string, { challenge: string; redirect: string; clientId: string; scope: string | null }>();
  const fake: Fake = {
    base: '',
    server: null as unknown as Server,
    registrations: [],
    authorizeParams: [],
    refreshGrants: 0,
    accessTokens: new Set(),
    refreshTokens: new Set(),
    lastAccess: '',
    revoke() {
      this.refreshTokens.clear();
    },
  };
  const issue = (scope?: string | null): Record<string, unknown> => {
    const access = `at_${randomBytes(12).toString('hex')}`;
    const refresh = `rt_${randomBytes(12).toString('hex')}`;
    fake.accessTokens.add(access);
    fake.refreshTokens.add(refresh);
    fake.lastAccess = access;
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: 3600,
      ...(scope ? { scope } : {}),
    };
  };

  fake.server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;

    if (path === '/.well-known/oauth-protected-resource/mcp' || path === '/.well-known/oauth-protected-resource') {
      return sendJson(res, 200, {
        // Path-aware: an MCP server at the origin's root (Calendly's) is the resource `<origin>/`.
        resource: path.endsWith('/mcp') ? `${publicBase}/mcp` : `${publicBase}/`,
        authorization_servers: [publicBase],
        scopes_supported: ['read', 'write'],
      });
    }
    if (path === '/.well-known/oauth-authorization-server') {
      return sendJson(res, 200, {
        issuer: publicBase,
        authorization_endpoint: `${publicBase}/authorize`,
        token_endpoint: `${publicBase}/token`,
        registration_endpoint: `${publicBase}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        ...(fake.readsDocuments ? { client_id_metadata_document_supported: true } : {}),
      });
    }
    if (path === '/register' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      fake.registrations.push(body);
      return sendJson(res, 201, { ...body, client_id: `client-${fake.registrations.length}` });
    }
    if (path === '/authorize') {
      // Consents at once: the person said yes.
      fake.authorizeParams.push(url.searchParams);
      const code = `code_${randomBytes(8).toString('hex')}`;
      codes.set(code, {
        challenge: url.searchParams.get('code_challenge') ?? '',
        redirect: url.searchParams.get('redirect_uri') ?? '',
        clientId: url.searchParams.get('client_id') ?? '',
        scope: url.searchParams.get('scope'),
      });
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (path === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      if (form.get('grant_type') === 'authorization_code') {
        const code = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (
          !code ||
          code.challenge !== challenge ||
          code.redirect !== form.get('redirect_uri') ||
          code.clientId !== form.get('client_id')
        ) {
          return sendJson(res, 400, { error: 'invalid_grant' });
        }
        return sendJson(res, 200, issue(fake.grantScope === undefined ? code.scope : fake.grantScope));
      }
      if (form.get('grant_type') === 'refresh_token') {
        fake.refreshGrants += 1;
        const rt = form.get('refresh_token') ?? '';
        if (!fake.refreshTokens.has(rt)) return sendJson(res, 400, { error: 'invalid_grant' });
        fake.refreshTokens.delete(rt); // rotated: single use
        return sendJson(res, 200, issue(fake.refreshScope));
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' });
    }
    if (path === '/mcp') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      if (!fake.accessTokens.has(token)) {
        res.writeHead(401, {
          'www-authenticate': `Bearer resource_metadata="${publicBase}/.well-known/oauth-protected-resource/mcp"`,
          'content-type': 'application/json',
        });
        return res.end(JSON.stringify({ error: 'invalid_token' }));
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      const body = JSON.parse(await readBody(req)) as unknown;
      const server = new McpServer({ name: 'fake-linear', version: '1.0.0' });
      server.registerTool('whoami', { description: 'Who am I', annotations: { readOnlyHint: true } }, async () => ({
        content: [{ type: 'text', text: 'you' }],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
      return;
    }
    sendJson(res, 404, { error: 'not_found' });
  });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  fake.base = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
  return fake;
}

/** A fetch that sends `https://mcp.linear.app` (or another vendor origin) to the fake. */
function rewriting(fake: Fake, publicBase = PUBLIC): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return fetch(href.startsWith(publicBase) ? fake.base + href.slice(publicBase.length) : href, init);
  }) as typeof fetch;
}

/** The https hand-back page on lobstack.ai, as the app registers it. */
const HAND_BACK = 'https://www.lobstack.ai/oauth/mcp/callback';

/*
 * What the hand-back page does with a request (the site's
 * src/lib/mcp-callback.ts, which has its own tests): the port from
 * `<port>.<nonce>`, and 127.0.0.1 at the fixed path, carrying only the OAuth
 * response parameters. Anything else is not forwarded.
 */
function handBackTarget(pageUrl: string): string | null {
  const page = new URL(pageUrl);
  if (page.origin + page.pathname !== HAND_BACK) return null;
  const m = /^([1-9][0-9]{3,4})\.[A-Za-z0-9_-]{43,128}$/.exec(page.searchParams.get('state') ?? '');
  if (!m || Number(m[1]) > 65535) return null;
  const to = new URL(`http://127.0.0.1:${m[1]}${MCP_CALLBACK_PATH}`);
  for (const k of ['code', 'state', 'iss', 'error', 'error_description']) {
    const v = page.searchParams.get(k);
    if (v) to.searchParams.set(k, v);
  }
  return to.href;
}

interface World {
  fake: Fake;
  store: Store;
  vault: SecretVault;
  bus: EventBus;
  deps: RpcDeps;
  callback: Server;
  callbackBase: string;
  mcp: McpSignIn;
  events: Array<{ event: EventName; data: unknown }>;
  logDir: string;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  /**
   * Be the person's browser: open the page, follow it back to the daemon --
   * through the hand-back page when that is where the vendor sends it.
   */
  browse: (authorizationUrl: string) => Promise<{ status: number; html: string; callbackUrl: string; handBackUrl?: string }>;
}

async function makeWorld(
  opts: { now?: () => number; ttlMs?: number; publicBase?: string; httpsRedirectUri?: string | null } = {},
): Promise<World> {
  const fake = await startFake(opts.publicBase ?? PUBLIC);
  const doFetch = rewriting(fake, opts.publicBase ?? PUBLIC);
  const logDir = mkdtempSync(join(tmpdir(), 'mcp-auth-log-'));
  setLogger(createLogger({ dir: logDir, level: 'debug', console: false }));

  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const vault = memoryVault();
  const bus = new EventBus();
  const events: World['events'] = [];
  bus.onAny((event, data) => events.push({ event, data }));
  const connectors = new ConnectorManager(store, vault, { fetch: doFetch });

  let port = 0;
  const mcp = new McpSignIn({
    redirectUri: () => `http://127.0.0.1:${port}${MCP_CALLBACK_PATH}`,
    fetch: doFetch,
    ...(opts.httpsRedirectUri !== undefined ? { httpsRedirectUri: opts.httpsRedirectUri } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.ttlMs ? { ttlMs: opts.ttlMs } : {}),
  });
  const callback = createHttpServer({
    version: 'test',
    isReady: () => true,
    mcpCallback: async (params) => {
      const page = await mcp.callback(params);
      return { status: page.status, html: callbackHtml(page) };
    },
  });
  await new Promise<void>((r) => callback.listen(0, '127.0.0.1', () => r()));
  port = (callback.address() as AddressInfo).port;
  const dir = mkdtempSync(join(tmpdir(), 'mcp-auth-'));

  const deps = {
    store,
    bus,
    connectors,
    vault,
    mcpSignIn: mcp,
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    workspaceDir: dir,
  } as unknown as RpcDeps;

  const browse: World['browse'] = async (authorizationUrl) => {
    const consent = await doFetch(authorizationUrl, { redirect: 'manual' });
    const location = consent.headers.get('location') ?? '';
    if (location.startsWith(`${HAND_BACK}?`)) {
      const callbackUrl = handBackTarget(location);
      if (!callbackUrl) throw new Error(`the hand-back page would not forward ${location}`);
      const page = await fetch(callbackUrl);
      return { status: page.status, html: await page.text(), callbackUrl, handBackUrl: location };
    }
    const page = await fetch(location);
    return { status: page.status, html: await page.text(), callbackUrl: location };
  };

  return {
    fake,
    store,
    vault,
    bus,
    deps,
    callback,
    callbackBase: `http://127.0.0.1:${port}`,
    mcp,
    events,
    logDir,
    call: <T>(method: string, params: unknown = {}) => dispatch(method, params, deps) as Promise<T>,
    browse,
  };
}

async function closeWorld(w: World): Promise<void> {
  w.mcp.stopAll();
  await new Promise<void>((r) => w.callback.close(() => r()));
  await new Promise<void>((r) => w.fake.server.close(() => r()));
  w.store.close();
  rmSync(w.logDir, { recursive: true, force: true });
  setLogger(createLogger({ dir: null, level: 'info', console: true }));
  forgetSecretsForRedaction();
}

async function waitFor<T>(fn: () => T | undefined, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

type SignInResult = { claimId: string; status: string; connectorId?: string; message?: string };
const results = (w: World): SignInResult[] =>
  w.events.filter((e) => e.event === 'connector.signInResult').map((e) => e.data as SignInResult);

describe('standard MCP sign-in', () => {
  let w: World;
  beforeEach(async () => {
    w = await makeWorld();
  });
  afterEach(async () => {
    await closeWorld(w);
  });

  /** Sign in to the hosted Linear and return the saved connector. */
  async function signIn(): Promise<Connector> {
    const started = await w.call<{ claimId: string; url: string; code: string; mode: string }>('connector.signIn', {
      kind: 'linear-hosted',
    });
    const page = await w.browse(started.url);
    expect(page.status).toBe(200);
    const done = await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
    expect(done.status).toBe('done');
    return w.store.connectors.require(done.connectorId!);
  }

  it('discovers, registers, signs in with PKCE, and saves the tokens to the vault only', async () => {
    const started = await w.call<{ claimId: string; url: string; code: string; mode: string }>('connector.signIn', {
      kind: 'linear-hosted',
    });
    expect(started.mode).toBe('mcp');
    expect(started.code).toBe('');

    // Registered exactly as a public native client should be.
    expect(w.fake.registrations).toHaveLength(1);
    expect(w.fake.registrations[0]).toMatchObject({
      client_name: 'Lobstack',
      redirect_uris: [`${w.callbackBase}${MCP_CALLBACK_PATH}`],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
    });

    // The page the person is sent to: the vendor's, https, with PKCE and a state.
    const url = new URL(started.url);
    expect(url.origin).toBe(PUBLIC);
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('resource')).toBe(`${PUBLIC}/mcp`);

    const page = await w.browse(started.url);
    expect(page.status).toBe(200);
    expect(page.html).toContain('is connected</h1>');

    const done = await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
    expect(done.status).toBe('done');
    const connector = w.store.connectors.require(done.connectorId!);
    expect(connector.kind).toBe('linear-hosted');
    expect(connector.transport).toBe('http');
    // Nothing of the sign-in in the database row.
    expect(connector.configJson).not.toContain(w.fake.lastAccess);
    expect(connector.configJson).not.toContain(MCP_OAUTH_KEY);
    const stored = readStoredOAuth(await w.vault.get(connector.credentialRef!));
    expect(stored).toMatchObject({ via: 'mcp', serverUrl: `${PUBLIC}/mcp`, tokens: { access_token: w.fake.lastAccess } });
    expect(stored?.client?.client_id).toBe('client-1');
    expect(stored?.expiresAt).toBeGreaterThan(Date.now());
  });

  it('hands the token over as a bearer header, and the server accepts it', async () => {
    const connector = await signIn();
    const { specs, skipped } = await w.deps.connectors.specsFor([connector.id], { profileScope: { botId: 'bot_1' } });
    expect(skipped).toEqual([]);
    const spec = specs[0]!;
    expect(spec).toMatchObject({ transport: 'http', url: `${PUBLIC}/mcp` });
    expect(spec.headers?.Authorization).toBe(`Bearer ${w.fake.lastAccess}`);

    // The same spec, pointed at the fake, through the runtime's own client.
    const pool = await McpPool.connect([{ ...spec, url: `${w.fake.base}/mcp` }], undefined, { timeoutMs: 5000 });
    try {
      expect(pool.status()[0]?.connected).toBe(true);
      expect(pool.tools().map((t) => t.tool)).toContain('whoami');
    } finally {
      await pool.close();
    }
    // And without it, the server refuses: the header is doing the work.
    const bare = await McpPool.connect([{ ...spec, url: `${w.fake.base}/mcp`, headers: {} }], undefined, { timeoutMs: 5000 });
    try {
      expect(bare.status()[0]?.connected).toBe(false);
    } finally {
      await bare.close();
    }
  });

  it('accepts a state once: a replayed or unknown callback is refused and changes nothing', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'linear-hosted' });
    const first = await w.browse(started.url);
    expect(first.status).toBe(200);
    await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
    const before = w.store.connectors.list().length;

    const replay = await fetch(first.callbackUrl);
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain('has been used');

    const forged = new URL(first.callbackUrl);
    forged.searchParams.set('state', 'not-a-state-this-daemon-made');
    expect((await fetch(forged)).status).toBe(400);

    expect(w.store.connectors.list()).toHaveLength(before);
    expect(results(w)).toHaveLength(1);
    expect(w.mcp.inFlight).toBe(0);
  });

  it('reports a refused consent, and saves nothing', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'linear-hosted' });
    const state = new URL(started.url).searchParams.get('state')!;
    const res = await fetch(`${w.callbackBase}${MCP_CALLBACK_PATH}?error=access_denied&state=${state}`);
    expect(res.status).toBe(400);
    const r = await waitFor(() => results(w).find((x) => x.claimId === started.claimId));
    expect(r).toMatchObject({ status: 'error' });
    expect(r.message).toMatch(/did not grant access/);
    expect(w.store.connectors.list()).toHaveLength(0);
  });

  it('signs an existing connector in again, reusing its registration', async () => {
    const connector = await signIn();
    const firstToken = w.fake.lastAccess;
    const again = await w.call<{ claimId: string; url: string }>('connector.signIn', {
      kind: 'linear-hosted',
      connectorId: connector.id,
    });
    expect(w.fake.registrations).toHaveLength(1);
    await w.browse(again.url);
    await waitFor(() => results(w).find((r) => r.claimId === again.claimId));
    expect(w.store.connectors.list()).toHaveLength(1);
    const stored = readStoredOAuth(await w.vault.get(connector.credentialRef!));
    expect(stored?.tokens.access_token).not.toBe(firstToken);
    expect(stored?.tokens.access_token).toBe(w.fake.lastAccess);
  });

  it('renews a token close to expiry before a run, once for two runs at the same time', async () => {
    const connector = await signIn();
    const ref = connector.credentialRef!;
    const stored = readStoredOAuth(await w.vault.get(ref))!;
    await w.vault.put(ref, { ...await w.vault.get(ref), [MCP_OAUTH_KEY]: writeStoredOAuth({ ...stored, expiresAt: Date.now() + 30_000 }) });
    const old = stored.tokens.access_token;

    await Promise.all([w.deps.connectors.refreshSignIns([connector.id]), w.deps.connectors.refreshSignIns([connector.id])]);
    expect(w.fake.refreshGrants).toBe(1);

    const renewed = readStoredOAuth(await w.vault.get(ref))!;
    expect(renewed.tokens.access_token).not.toBe(old);
    expect(renewed.expiresAt).toBeGreaterThan(Date.now() + 30 * 60_000);
    const { specs } = await w.deps.connectors.specsFor([connector.id], { profileScope: { botId: 'bot_1' } });
    expect(specs[0]?.headers?.Authorization).toBe(`Bearer ${renewed.tokens.access_token}`);
  });

  it('a refused renewal signs the connector out, and a run skips it with the reason instead of failing', async () => {
    const connector = await signIn();
    const ref = connector.credentialRef!;
    const stored = readStoredOAuth(await w.vault.get(ref))!;
    await w.vault.put(ref, { ...await w.vault.get(ref), [MCP_OAUTH_KEY]: writeStoredOAuth({ ...stored, expiresAt: Date.now() - 1000 }) });
    w.fake.revoke();

    await w.deps.connectors.refreshSignIns([connector.id]);
    const row = w.store.connectors.require(connector.id);
    expect(row).toMatchObject({ status: 'error', checkOutcome: 'auth_failed' });
    expect(row.statusMessage).toMatch(/Press Log in again/);

    const { specs, skipped } = await w.deps.connectors.specsFor([connector.id], { profileScope: { botId: 'bot_1' } });
    expect(specs).toEqual([]);
    expect(skipped[0]).toMatch(/Linear: The login to Linear has ended.*Press Log in again/);
    // Not retried on every run: signed out stays signed out until a new sign-in.
    await w.deps.connectors.refreshSignIns([connector.id]);
    expect(w.fake.refreshGrants).toBe(1);
  });

  it('a renewal that cannot reach the service keeps the sign-in for next time', async () => {
    const connector = await signIn();
    const ref = connector.credentialRef!;
    const stored = readStoredOAuth(await w.vault.get(ref))!;
    await w.vault.put(ref, { ...await w.vault.get(ref), [MCP_OAUTH_KEY]: writeStoredOAuth({ ...stored, expiresAt: Date.now() - 1000 }) });
    await new Promise<void>((r) => w.fake.server.close(() => r()));
    w.fake.server.closeAllConnections?.();

    await w.deps.connectors.refreshSignIns([connector.id]);
    const after = readStoredOAuth(await w.vault.get(ref))!;
    expect(after.signedOut).toBeFalsy();
    expect(after.tokens.refresh_token).toBe(stored.tokens.refresh_token);
    const { skipped } = await w.deps.connectors.specsFor([connector.id], { profileScope: { botId: 'bot_1' } });
    expect(skipped[0]).toMatch(/could not be renewed just now/);
    // Restart so afterEach can close it.
    await new Promise<void>((r) => w.fake.server.listen(0, '127.0.0.1', () => r()));
  });

  it('never writes a token to the log, an event or the database', async () => {
    const connector = await signIn();
    const stored = readStoredOAuth(await w.vault.get(connector.credentialRef!))!;
    const secrets = [stored.tokens.access_token, stored.tokens.refresh_token!];

    // Even a careless line that carries one is scrubbed, because every token
    // read or written was registered for redaction.
    log().warn('test', 'a careless line', { header: `Bearer ${secrets[0]}`, detail: `refresh=${secrets[1]}` });
    const logText = readFileSync(join(w.logDir, 'daemon.log'), 'utf8');
    const eventText = JSON.stringify(w.events);
    const rowText = JSON.stringify(w.store.connectors.list());
    for (const secret of secrets) {
      expect(logText).not.toContain(secret);
      expect(eventText).not.toContain(secret);
      expect(rowText).not.toContain(secret);
    }
    expect(logText).toContain('a careless line');
  });

  it('refuses a kind that is waiting on its vendor, to add or to sign in', async () => {
    await expect(w.call('connector.add', { kind: 'quickbooks', config: {} })).rejects.toThrow(/isn’t switched on yet/);
    await expect(w.call('connector.signIn', { kind: 'quickbooks' })).rejects.toThrow(/isn’t switched on yet/);
    await expect(w.call('connector.signIn', { kind: 'postgres' })).rejects.toThrow(/isn’t available/);
    expect(w.fake.registrations).toHaveLength(0);
  });

  it('checks a new connector’s settings before a browser opens', async () => {
    await expect(w.call('connector.signIn', { kind: 'supabase-hosted' })).rejects.toThrow(/Project ref is required/);
    expect(w.fake.registrations).toHaveLength(0);
  });

  it('never takes a sign-in record from a client', async () => {
    const forged: StoredOAuth = { v: 1, via: 'mcp', tokens: { access_token: 'forged', token_type: 'Bearer' }, expiresAt: null };
    const c = await w.call<Connector>('connector.add', {
      kind: 'airtable-hosted',
      config: { [MCP_OAUTH_KEY]: writeStoredOAuth(forged) },
      secrets: { [MCP_OAUTH_KEY]: writeStoredOAuth(forged) },
    });
    expect(c.credentialRef).toBeNull();
    expect(c.configJson).not.toContain('forged');
    expect(c.status).toBe('error');
    expect(c.statusMessage).toMatch(/Not logged in to Airtable yet/);
  });
});

/*
 * A CONNECTOR THAT ASKS FOR LESS THAN THE SERVER OFFERS.
 *
 * Coinbase's server lists trading and transfer scopes beside the read ones,
 * and the SDK would ask for all of them. With the catalogue's `scopes`, the
 * registration and the authorize request carry exactly those, and a token that
 * comes back with anything more -- or that will not say what it holds -- is
 * refused and never saved.
 */
describe('a sign-in with narrowed scopes', () => {
  let w: World;
  beforeEach(async () => {
    w = await makeWorld();
  });
  afterEach(async () => {
    await closeWorld(w);
  });

  async function signInWith(scopes: string[]): Promise<{ outcome: unknown; page: { status: number; html: string } }> {
    let outcome: unknown = null;
    const started = await w.mcp.start({ serverUrl: `${PUBLIC}/mcp`, label: 'Coinbase', scopes }, (o) => {
      outcome = o;
    });
    const page = await w.browse(started.url);
    return { outcome, page };
  }

  it('registers and asks for exactly those scopes, not everything the server lists', async () => {
    const { outcome } = await signInWith(['read']);
    expect(w.fake.registrations.at(-1)?.scope).toBe('read');
    expect(w.fake.authorizeParams.at(-1)?.get('scope')).toBe('read');
    expect(outcome).toMatchObject({ status: 'ready', oauth: { scopes: ['read'], tokens: { scope: 'read' } } });
  });

  it('without them, still asks for every listed scope, as before', async () => {
    let outcome: unknown = null;
    const started = await w.mcp.start({ serverUrl: `${PUBLIC}/mcp`, label: 'Linear' }, (o) => {
      outcome = o;
    });
    await w.browse(started.url);
    expect(w.fake.authorizeParams.at(-1)?.get('scope')).toBe('read write');
    expect((outcome as { oauth: StoredOAuth }).oauth.scopes).toBeUndefined();
  });

  it('refuses a token granted more than it asked for, and saves nothing', async () => {
    w.fake.grantScope = 'read write';
    const { outcome, page } = await signInWith(['read']);
    expect(page.status).toBe(400);
    expect(page.html).toMatch(/granted more than this connector asks for \(write\)/);
    expect(outcome).toMatchObject({ status: 'error' });
  });

  it('refuses a token that does not say what it was granted', async () => {
    w.fake.grantScope = null;
    const { outcome, page } = await signInWith(['read']);
    expect(page.status).toBe(400);
    expect(outcome).toMatchObject({ status: 'error', message: expect.stringMatching(/did not say what access/) });
  });

  it('ends the sign-in when a renewal comes back wider, and keeps it when the renewal says nothing', async () => {
    const { outcome } = await signInWith(['read']);
    const oauth = { ...(outcome as { oauth: StoredOAuth }).oauth, expiresAt: Date.now() - 1 };
    const fetchFn = rewriting(w.fake);

    const quiet = await refreshStoredOAuth(oauth, { fetch: fetchFn });
    expect(quiet.ok).toBe(true);

    w.fake.refreshScope = 'read write';
    const wider = await refreshStoredOAuth(quiet.oauth, { fetch: fetchFn });
    expect(wider).toMatchObject({ ok: false, permanent: true, oauth: { signedOut: true } });
  });

  it('checks scopes by exact name', () => {
    const allowed = ['mcp:accounts:read', 'offline_access'];
    expect(scopeProblem('mcp:accounts:read offline_access', allowed, 'Coinbase')).toBeNull();
    expect(scopeProblem('mcp:accounts:read', allowed, 'Coinbase')).toBeNull();
    expect(scopeProblem('mcp:accounts:read mcp:transfers:create', allowed, 'Coinbase')).toMatch(/mcp:transfers:create/);
    expect(scopeProblem('', allowed, 'Coinbase')).toMatch(/did not say/);
    expect(scopeProblem(undefined, allowed, 'Coinbase')).toMatch(/did not say/);
  });
});

describe('a sign-in in progress', () => {
  it('expires after its time is up, and the late callback is refused', async () => {
    let now = Date.now();
    const w = await makeWorld({ now: () => now, ttlMs: 60_000 });
    try {
      const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'linear-hosted' });
      now += 61_000;
      const page = await w.browse(started.url);
      expect(page.status).toBe(400);
      expect(page.html).toContain('took too long');
      const r = await waitFor(() => results(w).find((x) => x.claimId === started.claimId));
      expect(r.status).toBe('expired');
      expect(w.store.connectors.list()).toHaveLength(0);
    } finally {
      await closeWorld(w);
    }
  });

  it('is forgotten on cancel', async () => {
    const w = await makeWorld();
    try {
      const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'linear-hosted' });
      expect(w.mcp.inFlight).toBe(1);
      await w.call('connector.signInCancel', { claimId: started.claimId });
      expect(w.mcp.inFlight).toBe(0);
      expect((await w.browse(started.url)).status).toBe(400);
    } finally {
      await closeWorld(w);
    }
  });
});

describe('the callback route', () => {
  it('answers GET only, sends no referrer and is not cached', async () => {
    const server = createHttpServer({
      version: 'test',
      isReady: () => true,
      mcpCallback: async () => ({ status: 200, html: callbackHtml({ status: 200, title: 'T <x>', message: 'M' }) }),
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${base}${MCP_CALLBACK_PATH}?code=c&state=s`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
      const html = await res.text();
      expect(html).toContain('T &lt;x&gt;');
      expect((await fetch(`${base}${MCP_CALLBACK_PATH}`, { method: 'POST' })).status).toBe(405);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('is absent on a daemon with no sign-in wired', async () => {
    const server = createHttpServer({ version: 'test', isReady: () => true });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${MCP_CALLBACK_PATH}?state=x`);
      expect(res.status).toBe(404);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

/*
 * THE HTTPS HAND-BACK (Calendly).
 *
 * A server that refuses an http redirect gets lobstack.ai's hand-back page as
 * the redirect URI; the page forwards the answer to this daemon's loopback
 * route, and the state carries the port it needs. Driven here through the
 * real RPC, the real catalogue entry for Calendly, and the daemon's real
 * callback route, with the fake vendor answering as Calendly.
 */
describe('a sign-in through the https hand-back', () => {
  const CALENDLY = 'https://mcp.calendly.com';
  let w: World;
  beforeEach(async () => {
    w = await makeWorld({ publicBase: CALENDLY, httpsRedirectUri: HAND_BACK });
  });
  afterEach(async () => {
    await closeWorld(w);
  });

  it('registers and authorizes with the https page, and puts the daemon’s port in the state', async () => {
    const started = await w.call<{ claimId: string; url: string; mode: string }>('connector.signIn', { kind: 'calendly' });
    expect(started.mode).toBe('mcp');
    expect(w.fake.registrations).toHaveLength(1);
    expect(w.fake.registrations[0]).toMatchObject({ redirect_uris: [HAND_BACK], token_endpoint_auth_method: 'none' });

    const url = new URL(started.url);
    expect(url.origin).toBe(CALENDLY);
    expect(url.searchParams.get('redirect_uri')).toBe(HAND_BACK);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const port = new URL(w.callbackBase).port;
    expect(url.searchParams.get('state')).toMatch(new RegExp(`^${port}\\.[A-Za-z0-9_-]{43}$`));
  });

  it('completes when the page hands the code to the loopback route, redeeming it with the https redirect', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'calendly' });
    const page = await w.browse(started.url);
    // The browser went through the page, and the daemon's own listener finished it.
    expect(page.handBackUrl?.startsWith(`${HAND_BACK}?`)).toBe(true);
    expect(page.callbackUrl.startsWith(`${w.callbackBase}${MCP_CALLBACK_PATH}?`)).toBe(true);
    expect(page.status).toBe(200);
    expect(page.html).toContain('is connected</h1>');

    const done = await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
    expect(done.status).toBe('done');
    const connector = w.store.connectors.require(done.connectorId!);
    expect(connector.kind).toBe('calendly');
    // The fake's token endpoint refuses a redirect_uri that differs from the authorize request's,
    // so a token here means the exchange named the https page too.
    const stored = readStoredOAuth(await w.vault.get(connector.credentialRef!));
    expect(stored).toMatchObject({ via: 'mcp', serverUrl: CALENDLY, redirectUri: HAND_BACK, tokens: { access_token: w.fake.lastAccess } });
  });

  it('a state with another port or nonce is not this sign-in: refused, and the real one still completes', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'calendly' });
    const state = new URL(started.url).searchParams.get('state')!;
    const [port, nonce] = state.split('.') as [string, string];
    const forged = [`${Number(port) + 1}.${nonce}`, `${port}.${'A'.repeat(43)}`, nonce];
    for (const s of forged) {
      const res = await fetch(`${w.callbackBase}${MCP_CALLBACK_PATH}?code=stolen&state=${encodeURIComponent(s)}`);
      expect(res.status, s).toBe(400);
      expect(await res.text()).toContain('has been used');
    }
    expect(w.mcp.inFlight).toBe(1);
    expect((await w.browse(started.url)).status).toBe(200);
    await waitFor(() => results(w).find((r) => r.claimId === started.claimId && r.status === 'done'));
  });

  it('a refusal the page hands back ends the sign-in with the reason, and saves nothing', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'calendly' });
    const state = new URL(started.url).searchParams.get('state')!;
    const target = handBackTarget(`${HAND_BACK}?error=access_denied&error_description=denied&state=${encodeURIComponent(state)}`)!;
    expect(target.startsWith(`${w.callbackBase}${MCP_CALLBACK_PATH}?`)).toBe(true);
    const res = await fetch(target);
    expect(res.status).toBe(400);
    const r = await waitFor(() => results(w).find((x) => x.claimId === started.claimId));
    expect(r).toMatchObject({ status: 'error' });
    expect(r.message).toMatch(/did not grant access \(denied\)/);
    expect(w.store.connectors.list()).toHaveLength(0);
  });

  it('reuses the registration made for the https page when signing in again', async () => {
    const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'calendly' });
    await w.browse(started.url);
    const done = await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
    const again = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'calendly', connectorId: done.connectorId });
    expect(w.fake.registrations).toHaveLength(1);
    expect(new URL(again.url).searchParams.get('client_id')).toBe('client-1');
  });

  it('leaves every other connector on the loopback, with a plain state', async () => {
    const started = await w.mcp.start({ serverUrl: CALENDLY, label: 'Plain' }, () => undefined);
    const url = new URL(started.url);
    expect(url.searchParams.get('redirect_uri')).toBe(`${w.callbackBase}${MCP_CALLBACK_PATH}`);
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(w.fake.registrations.at(-1)?.redirect_uris).toEqual([`${w.callbackBase}${MCP_CALLBACK_PATH}`]);
  });
});

describe('a service lobstack.ai has an app for', () => {
  it('is an ordinary log-in in the app the moment its key is in, with no update', async () => {
    const w = await makeWorld();
    let on: string[] = [];
    w.deps.signIn = { providers: async () => on } as unknown as RpcDeps['signIn'];
    const asked = async (kind: string) => (await w.call<Array<{ kind: string; status: string}>>('connector.catalog')).find((e) => e.kind === kind)!;
    try {
      expect(await asked('gmail')).toMatchObject({ status: 'requested' });
      on = ['gmail', 'zoom'];
      expect((await asked('gmail')).status).toBe('available');
      expect((await asked('zoom')).status).toBe('available');
      expect(await asked('google-drive')).toMatchObject({ status: 'requested' });
    } finally {
      await closeWorld(w);
    }
  });
});

describe('a service that reads who this app is at an address', () => {
  it('is given lobstack.ai’s, or a cloud computer’s own, and nothing is registered', async () => {
    const VERCEL = 'https://mcp.vercel.com';
    const fake = await startFake(VERCEL);
    fake.readsDocuments = true;
    const cloud = 'https://quiet-otter-1.lobstack.cloud';
    try {
      for (const [redirectUri, from] of [['http://127.0.0.1:8787/oauth/mcp/callback', 'https://www.lobstack.ai'], [`${cloud}${MCP_CALLBACK_PATH}`, cloud]] as const) {
        const mcp = new McpSignIn({ redirectUri, httpsRedirectUri: HAND_BACK, fetch: rewriting(fake, VERCEL) });
        const { url } = await mcp.start({ serverUrl: VERCEL, label: 'Vercel', httpsRedirect: true, clientDoc: true }, () => undefined);
        mcp.stopAll();
        const doc = clientDocument(from);
        expect(new URL(url).searchParams.get('client_id')).toBe(doc.client_id);
        expect(doc.redirect_uris).toEqual([new URL(url).searchParams.get('redirect_uri')]);
      }
      expect(fake.registrations).toHaveLength(0);
    } finally {
      fake.server.close();
    }
  });

  it('logs a person in to their own company’s address, end to end, and renews', async () => {
    const ZENDESK = 'https://acme.zendesk.com';
    const w = await makeWorld({ publicBase: ZENDESK, httpsRedirectUri: HAND_BACK });
    w.fake.readsDocuments = true;
    try {
      await expect(w.call('connector.signIn', { kind: 'zendesk', config: { subdomain: 'no good' } })).rejects.toThrow(/isn’t right/);
      const started = await w.call<{ claimId: string; url: string }>('connector.signIn', { kind: 'zendesk', config: { subdomain: 'https://acme.zendesk.com/agent' } });
      await w.browse(started.url);
      const done = await waitFor(() => results(w).find((r) => r.claimId === started.claimId));
      expect(done, done.message).toMatchObject({ status: 'done' });
      const c = w.store.connectors.require(done.connectorId!);
      const stored = readStoredOAuth(await w.vault.get(c.credentialRef!))!;
      expect(stored).toMatchObject({ serverUrl: `${ZENDESK}/mcp`, client: { client_id: 'https://www.lobstack.ai/oauth/client-metadata.json' } });
      expect(w.fake.registrations).toHaveLength(0);
      expect((await refreshStoredOAuth(stored, { fetch: rewriting(w.fake, ZENDESK) })).ok).toBe(true);
      // Again, at the address it was saved with.
      await w.browse((await w.call<{ url: string }>('connector.signIn', { kind: 'zendesk', connectorId: c.id })).url);
      expect(w.fake.registrations).toHaveLength(0);
      expect(w.fake.authorizeParams.at(-1)?.get('resource')).toBe(`${ZENDESK}/mcp`);
    } finally {
      await closeWorld(w);
    }
  });

  it('is answered only by a daemon with an address of its own', async () => {
    for (const [clientDoc, status] of [[() => clientDocument('https://a.lobstack.cloud'), 200], [() => null, 404]] as const) {
      const http = createHttpServer({ version: 'test', isReady: () => true, clientDocument: clientDoc });
      await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
      const res = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/oauth/client-metadata.json`);
      expect(res.status).toBe(status);
      if (status === 200) expect(((await res.json()) as { client_id: string }).client_id).toBe('https://a.lobstack.cloud/oauth/client-metadata.json');
      http.close();
    }
  });
});

describe('the https hand-back, misconfigured', () => {
  it('a build with no hand-back page refuses such a sign-in before registering anything', async () => {
    const w = await makeWorld({ publicBase: 'https://mcp.calendly.com', httpsRedirectUri: null });
    try {
      await expect(w.call('connector.signIn', { kind: 'calendly' })).rejects.toThrow(/secure sign-in page/);
      expect(w.fake.registrations).toHaveLength(0);
      expect(w.mcp.inFlight).toBe(0);
    } finally {
      await closeWorld(w);
    }
  });

  it('refuses a hand-back address that is not https, or that carries a query', () => {
    const loopback = 'http://127.0.0.1:8787/oauth/mcp/callback';
    for (const bad of ['http://evil.example/oauth/mcp/callback', 'javascript:alert(1)', 'not a url', `${HAND_BACK}?next=x`]) {
      expect(() => new McpSignIn({ redirectUri: loopback, httpsRedirectUri: bad }), bad).toThrow(/https address/);
    }
    expect(() => new McpSignIn({ redirectUri: loopback, httpsRedirectUri: HAND_BACK })).not.toThrow();
  });

  it('on a cloud computer the browser comes back to its own https address, whatever the server asked for', async () => {
    const CALENDLY = 'https://mcp.calendly.com';
    const fake = await startFake(CALENDLY);
    const own = `https://quiet-otter-1.lobstack.cloud${MCP_CALLBACK_PATH}`;
    const mcp = new McpSignIn({ redirectUri: own, httpsRedirectUri: HAND_BACK, fetch: rewriting(fake, CALENDLY) });
    try {
      for (const httpsRedirect of [true, false]) {
        const { url } = await mcp.start({ serverUrl: `${CALENDLY}/mcp`, label: 'Calendly', httpsRedirect }, () => undefined);
        expect(new URL(url).searchParams.get('redirect_uri')).toBe(own);
      }
    } finally {
      mcp.stopAll();
      fake.server.close();
    }
  });

  it('refuses to start when the daemon’s own port is one the page will not forward to', async () => {
    const mcp = new McpSignIn({ redirectUri: 'http://127.0.0.1:80/oauth/mcp/callback', httpsRedirectUri: HAND_BACK });
    await expect(
      mcp.start({ serverUrl: 'https://mcp.calendly.com', label: 'Calendly', httpsRedirect: true }, () => undefined),
    ).rejects.toThrow(/port 1024 or above/);
    expect(mcp.inFlight).toBe(0);
  });
});

describe('the page the browser ends on', () => {
  it('shows whose page it was, says nothing it was handed as anything but words, and asks nobody for anything', () => {
    const html = callbackHtml({ status: 200, title: '<b>Linear</b> is connected', message: 'ok', company: 'Linear' });
    expect(html).toContain('&lt;b&gt;Linear');
    /* All of it is in the page: the installed app has no window to ask (Monid showed an M there, 2026-12-31). */
    expect(html).not.toMatch(/<script|https?:\/\/|url\((?!data:\w+\/[\w-]+;base64,\w)|src="(?!data:image\/svg\+xml;base64,\w)/);
    expect(callbackHtml({ status: 400, title: 'x', message: 'y', company: '../../etc' })).toContain('<div class="tile">.</div>');
  });

  it('shows every app’s own logo, and never a letter for one a person can log in to', () => {
    const people = [...CONNECTOR_CATALOG.filter((e) => e.auth === 'signin' && !e.legacy).map((e) => e.label), 'OpenRouter', 'Hugging Face'];
    expect(people.length).toBeGreaterThan(100);
    for (const company of people) {
      const html = callbackHtml({ status: 200, title: `${company} is connected`, message: 'ok', company });
      const kind = CONNECTOR_CATALOG.find((e) => e.label === company)?.kind.replace(/-hosted$/, '') ?? company.toLowerCase().replace(' ', '');
      const mark = readFileSync(join(import.meta.dirname, `../../../ui/public/marks/${kind}.svg`)).toString('base64');
      expect(html.includes(`base64,${mark}"`), company).toBe(true);
    }
  });
});
