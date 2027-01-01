import { randomBytes } from 'node:crypto';
import { arrivalHtml } from './arrival.js';
import {
  auth,
  discoverOAuthServerInfo,
  refreshAuthorization,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  InvalidClientError,
  InvalidGrantError,
  OAuthError,
  UnauthorizedClientError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import { redact, rememberSecretForRedaction } from '../vault.js';

/*
 * STANDARD MCP SIGN-IN.
 *
 * Most hosted MCP servers now protect themselves with OAuth 2.1 the way the
 * MCP spec describes: a 401 names the server's protected-resource metadata,
 * that names an authorization server, and the authorization server lets any
 * client register itself (dynamic client registration) and sign a person in
 * with PKCE. No client secret exists anywhere, which is what makes it safe for
 * a desktop app -- unlike the relay flow in signIn.ts, which exists because
 * GitHub, Slack and friends only issue tokens to a client that keeps a secret.
 *
 * The SDK does the protocol (`auth()`: discovery, registration, PKCE, the code
 * exchange). This file does the three things it leaves to its caller:
 *
 *   - Where the state lives. During a sign-in, in memory, keyed by a random
 *     `state` that is single-use and dies after ten minutes. After it, in the
 *     vault, as one JSON value under the connector's own credential ref -- so
 *     removing the connector removes its tokens with no second sweep.
 *   - Where the browser comes back to: `http://127.0.0.1:<port>/oauth/mcp/callback`
 *     on this daemon (httpServer.ts). A loopback redirect is what RFC 8252
 *     prescribes for a native app, and it means the code never leaves this
 *     machine. A few servers (Calendly) refuse to register an http redirect;
 *     for those, and only those, the catalogue says `redirect: 'https'` and
 *     the browser goes through the hand-back page on lobstack.ai instead,
 *     which passes the answer on to this same loopback route. See "THE HTTPS
 *     HAND-BACK" below.
 *     On a Lobstack Cloud computer the browser is on another machine, so it
 *     comes back to this app's own https address, at the same path. The door
 *     in front lets through only the person whose computer it is.
 *   - Keeping a token fresh. The runtime and the Copilot engine both take an
 *     http server as a URL plus headers, so the token is handed over as a
 *     plain `Authorization: Bearer` header, renewed before a run when it is
 *     close to expiry (manager.ts, `refreshSignIns`).
 *
 * Tokens pass through `rememberSecretForRedaction` every time they are read or
 * written, so a log line or an error that happens to contain one is scrubbed.
 * Nothing here logs, and nothing here emits a token on the bus.
 */

/** The vault key a connector's sign-in lives under, beside its other secrets. */
export const MCP_OAUTH_KEY = 'mcpOAuth';
export const MCP_CALLBACK_PATH = '/oauth/mcp/callback';
export const MCP_CLIENT_DOC_PATH = '/oauth/client-metadata.json';
export const MCP_SIGNIN_TTL_MS = 10 * 60_000;
/** Renew this long before expiry, so a token does not lapse halfway into a run's first call. */
export const REFRESH_SKEW_MS = 2 * 60_000;

/** What is kept for one signed-in connector. */
export interface StoredOAuth {
  v: 1;
  /**
   * `mcp`: standard sign-in, renewed here. `relay`: tokens from lobstack.ai,
   * renewed through the relay's refresh route when `relayProvider` is set
   * (sign-ins saved before 2026-10-30 have none and must sign in again).
   */
  via: 'mcp' | 'relay';
  /** The relay's provider id (`canva`, `google`), for renewing through lobstack.ai. */
  relayProvider?: string;
  /** The MCP server the tokens are for (without per-connector query options). */
  serverUrl?: string;
  /** The registered client, and the redirect it was registered with. */
  client?: OAuthClientInformationMixed;
  redirectUri?: string;
  discovery?: OAuthDiscoveryState;
  tokens: OAuthTokens;
  /** Epoch ms, or null when the server did not say. */
  expiresAt: number | null;
  /**
   * The only scopes this sign-in may hold (the catalogue's `scopes`), when the
   * connector narrows what it asks for. Checked on every token that arrives,
   * the first one and each renewal.
   */
  scopes?: string[];
  /** Set when a renewal was refused for good: the person has to sign in again. */
  signedOut?: boolean;
  /** Why the last renewal failed, for the connector's own message. */
  refreshError?: string;
  /** Which of the person's companies this is, kept here so it is locked away with the token. QuickBooks' number for it, Salesforce's address. */
  company?: string;
  /** QuickBooks: a practice company. */
  sandbox?: true;
}

function remember(tokens: OAuthTokens | undefined): void {
  if (!tokens) return;
  if (tokens.access_token) rememberSecretForRedaction(tokens.access_token);
  if (tokens.refresh_token) rememberSecretForRedaction(tokens.refresh_token);
  if (tokens.id_token) rememberSecretForRedaction(tokens.id_token);
}

/** The stored sign-in in a connector's secrets, or null. Every read registers the tokens for redaction. */
export function readStoredOAuth(secrets: Record<string, string>): StoredOAuth | null {
  const raw = secrets[MCP_OAUTH_KEY];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredOAuth;
    if (!parsed || parsed.v !== 1 || !parsed.tokens) return null;
    remember(parsed.tokens);
    if (parsed.client && 'client_secret' in parsed.client && parsed.client.client_secret) {
      rememberSecretForRedaction(parsed.client.client_secret);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredOAuth(oauth: StoredOAuth): string {
  remember(oauth.tokens);
  return JSON.stringify(oauth);
}

export function expiresAtFor(tokens: OAuthTokens, now: number): number | null {
  return typeof tokens.expires_in === 'number' && tokens.expires_in > 0 ? now + tokens.expires_in * 1000 : null;
}

/**
 * Why this sign-in cannot be used right now, in a sentence for the connector's
 * row, or null when it can. Used by the recipes' `validate`, so a connector in
 * this state is skipped with the sentence instead of failing a run.
 */
export function signInProblem(oauth: StoredOAuth | null, label: string, now = Date.now()): string | null {
  if (!oauth || !oauth.tokens?.access_token) return `Not logged in to ${label} yet. Press Log in.`;
  if (oauth.signedOut) {
    return `The login to ${label} has ended${oauth.refreshError ? ` (${oauth.refreshError})` : ''}. Press Log in again.`;
  }
  if (oauth.expiresAt !== null && now >= oauth.expiresAt) {
    return oauth.refreshError
      ? `The login to ${label} expired and could not be renewed just now (${oauth.refreshError}). Try again, or press Sign in again.`
      : `The login to ${label} has expired. Press Log in again.`;
  }
  return null;
}

/** Should this sign-in be renewed before use? A standard one, or a relay one that knows its provider, with a refresh token. */
export function needsRefresh(oauth: StoredOAuth, now = Date.now()): boolean {
  return (
    (oauth.via === 'mcp' || (oauth.via === 'relay' && Boolean(oauth.relayProvider))) &&
    !oauth.signedOut &&
    Boolean(oauth.tokens.refresh_token) &&
    oauth.expiresAt !== null &&
    now >= oauth.expiresAt - REFRESH_SKEW_MS
  );
}

/**
 * Why a token's granted scopes are not acceptable for a connector that asked
 * for exactly `allowed`, or null when they are.
 *
 * FAILS CLOSED. A server that grants something outside the list -- trading on
 * a read-only exchange connector -- is refused, and so is one that does not
 * say what it granted: RFC 6749 lets a server leave `scope` out when it
 * granted exactly what was asked, but "we asked for read-only" is not proof of
 * a read-only token, and this is the one place that proof can be checked.
 */
export function scopeProblem(granted: string | undefined, allowed: readonly string[], label: string): string | null {
  const got = (granted ?? '').split(/\s+/).filter(Boolean);
  if (got.length === 0) {
    return `${label} did not say what access it granted, so the sign-in was not saved.`;
  }
  const extra = got.filter((s) => !allowed.includes(s));
  if (extra.length > 0) {
    return `${label} granted more than this connector asks for (${extra.join(', ')}), so the sign-in was not saved.`;
  }
  return null;
}

export function bearer(oauth: StoredOAuth): string {
  return `Bearer ${oauth.tokens.access_token}`;
}

function describe(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return redact(text).replace(/\s+/g, ' ').slice(0, 200);
}

/**
 * Renew a standard sign-in with its refresh token.
 *
 * Straight to `refreshAuthorization`, not through `auth()`: when a refresh
 * fails, `auth()` falls through to starting a NEW authorization, which here
 * would mean opening a browser nobody asked for from inside a scheduled run.
 * A refusal (`invalid_grant`, a revoked client) is permanent and the person
 * has to sign in again; anything else -- a network blip, a 500 -- keeps the
 * tokens and is tried again next time.
 */
export async function refreshStoredOAuth(
  oauth: StoredOAuth,
  opts: { fetch?: FetchLike; now?: () => number; relayOrigin?: string | null } = {},
): Promise<{ ok: true; oauth: StoredOAuth } | { ok: false; permanent: boolean; message: string; oauth: StoredOAuth }> {
  const now = opts.now ?? Date.now;
  const refreshToken = oauth.tokens.refresh_token;
  if (oauth.via === 'relay' && oauth.relayProvider && refreshToken && opts.relayOrigin) {
    return refreshThroughRelay(oauth, refreshToken, opts.relayOrigin, opts.fetch ?? fetch, now);
  }
  if (oauth.via !== 'mcp' || !refreshToken || !oauth.client || !oauth.serverUrl) {
    const message = 'it cannot be renewed from this app';
    return { ok: false, permanent: true, message, oauth: { ...oauth, signedOut: true, refreshError: message } };
  }
  try {
    const discovery =
      oauth.discovery?.authorizationServerUrl
        ? oauth.discovery
        : await discoverOAuthServerInfo(oauth.serverUrl, opts.fetch ? { fetchFn: opts.fetch } : {});
    const resource = discovery.resourceMetadata?.resource ? new URL(discovery.resourceMetadata.resource) : undefined;
    const tokens = await refreshAuthorization(discovery.authorizationServerUrl, {
      ...(discovery.authorizationServerMetadata ? { metadata: discovery.authorizationServerMetadata } : {}),
      clientInformation: oauth.client,
      refreshToken,
      ...(resource ? { resource } : {}),
      ...(opts.fetch ? { fetchFn: opts.fetch } : {}),
    });
    remember(tokens);
    /*
     * A renewal may leave `scope` out (it then means "what you had", which was
     * checked when it was granted). One that names a scope outside the list
     * ends the sign-in rather than quietly widening it.
     */
    if (oauth.scopes && tokens.scope) {
      const problem = scopeProblem(tokens.scope, oauth.scopes, 'The service');
      if (problem) {
        const message = 'a renewal came back with more access than this connector allows';
        return { ok: false, permanent: true, message, oauth: { ...oauth, signedOut: true, refreshError: message } };
      }
    }
    const next: StoredOAuth = {
      ...oauth,
      discovery,
      tokens,
      expiresAt: expiresAtFor(tokens, now()),
    };
    delete next.refreshError;
    delete next.signedOut;
    return { ok: true, oauth: next };
  } catch (err) {
    const permanent =
      err instanceof InvalidGrantError || err instanceof InvalidClientError || err instanceof UnauthorizedClientError;
    const message = permanent
      ? `${err instanceof OAuthError ? err.errorCode : 'refused'}: the service no longer accepts it`
      : describe(err);
    return {
      ok: false,
      permanent,
      message,
      oauth: { ...oauth, refreshError: message, ...(permanent ? { signedOut: true } : {}) },
    };
  }
}

/**
 * Renew a relay sign-in: lobstack.ai holds the client secret, so the refresh
 * token goes to its refresh route (`POST /api/oauth/<provider>/refresh`),
 * which adds the secret, asks the provider and returns the new token. The
 * relay marks a refusal that will not recover as `permanent`.
 */
async function refreshThroughRelay(
  oauth: StoredOAuth,
  refreshToken: string,
  origin: string,
  doFetch: FetchLike,
  now: () => number,
): Promise<{ ok: true; oauth: StoredOAuth } | { ok: false; permanent: boolean; message: string; oauth: StoredOAuth }> {
  let body: { token?: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }; error?: string; permanent?: boolean } = {};
  let status = 0;
  try {
    const res = await doFetch(`${origin}/api/oauth/${encodeURIComponent(oauth.relayProvider!)}/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    body = ((await res.json().catch(() => ({}))) ?? {}) as typeof body;
  } catch (err) {
    const message = describe(err);
    return { ok: false, permanent: false, message, oauth: { ...oauth, refreshError: message } };
  }
  const t = body.token;
  if (status >= 200 && status < 300 && t?.access_token) {
    const tokens: OAuthTokens = {
      access_token: t.access_token,
      token_type: 'Bearer',
      // A provider that keeps the same refresh token may not send it again.
      refresh_token: t.refresh_token ?? refreshToken,
      ...(typeof t.expires_in === 'number' ? { expires_in: t.expires_in } : {}),
      ...(t.scope ? { scope: t.scope } : {}),
    };
    remember(tokens);
    const next: StoredOAuth = { ...oauth, tokens, expiresAt: expiresAtFor(tokens, now()) };
    delete next.refreshError;
    delete next.signedOut;
    return { ok: true, oauth: next };
  }
  const permanent = body.permanent === true;
  const message = permanent
    ? `${body.error ?? 'refused'}: the service no longer accepts it`
    : `lobstack.ai could not renew it just now (${body.error ?? `HTTP ${status}`})`;
  return { ok: false, permanent, message, oauth: { ...oauth, refreshError: message, ...(permanent ? { signedOut: true } : {}) } };
}

/** Companies that ask for a log-in to be ended with them when somebody disconnects. */
const ENDED_THERE = new Set(['quickbooks', 'ebay', 'salesforce']);

/**
 * Disconnected: tell the company too, through lobstack.ai, which holds the
 * secret that takes. The token is gone from this computer either way, so a
 * company that can't be reached never stops anybody disconnecting.
 */
export async function endSignIn(oauth: StoredOAuth, origin: string | null, doFetch: FetchLike = fetch): Promise<boolean> {
  const token = oauth.tokens.refresh_token;
  if (!origin || !token || oauth.via !== 'relay' || !oauth.relayProvider || !ENDED_THERE.has(oauth.relayProvider)) return false;
  try {
    const res = await doFetch(`${origin}/api/oauth/${encodeURIComponent(oauth.relayProvider)}/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: token }),
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Who this app is, for a service that reads it at an address instead of
 * registering it. Served by a daemon that has an https address of its own;
 * lobstack.ai serves the same for the rest (its `client-metadata.json`).
 */
export function clientDocument(origin: string): Record<string, unknown> {
  return {
    client_id: new URL(MCP_CLIENT_DOC_PATH, origin).href,
    client_name: 'Lobstack',
    client_uri: 'https://www.lobstack.ai',
    logo_uri: 'https://www.lobstack.ai/brand/lobstack-mark-256.png',
    policy_uri: 'https://www.lobstack.ai/privacy',
    tos_uri: 'https://www.lobstack.ai/terms',
    redirect_uris: [new URL(MCP_CALLBACK_PATH, origin).href],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'web',
  };
}

/* ------------------------------------------------------------------ */
/* Signing in                                                          */
/* ------------------------------------------------------------------ */

interface Session {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  discovery?: OAuthDiscoveryState;
}

/**
 * The SDK's view of one sign-in in progress. Everything it saves lands in the
 * in-memory session; only a finished sign-in is written anywhere durable.
 */
class SessionProvider implements OAuthClientProvider {
  constructor(
    private readonly session: Session,
    private readonly redirect: string,
    private readonly stateValue: string,
    private readonly onRedirect: (url: URL) => void,
    /** Where this app is described, for a service that reads that instead of registering it. */
    readonly clientMetadataUrl?: string,
  ) {}

  get redirectUrl(): string {
    return this.redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Lobstack',
      redirect_uris: [this.redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  state(): string {
    return this.stateValue;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.session.client;
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.session.client = info;
  }

  tokens(): OAuthTokens | undefined {
    return this.session.tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    remember(tokens);
    this.session.tokens = tokens;
  }

  redirectToAuthorization(url: URL): void {
    this.onRedirect(url);
  }

  saveCodeVerifier(verifier: string): void {
    this.session.verifier = verifier;
  }

  codeVerifier(): string {
    if (!this.session.verifier) throw new Error('No sign-in in progress.');
    return this.session.verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.session.discovery = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.session.discovery;
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all' || scope === 'client') delete this.session.client;
    if (scope === 'all' || scope === 'tokens') delete this.session.tokens;
    if (scope === 'all' || scope === 'verifier') delete this.session.verifier;
    if (scope === 'all' || scope === 'discovery') delete this.session.discovery;
  }
}

export type McpSignInOutcome =
  | { status: 'ready'; oauth: StoredOAuth }
  | { status: 'error'; message: string }
  | { status: 'expired' };

/** What the callback page says. Plain text in, escaped on the way out. */
export interface CallbackPage {
  status: number;
  title: string;
  message: string;
  /** Whose page they came from, once that is known. */
  company?: string;
}

interface Pending {
  claimId: string;
  state: string;
  serverUrl: string;
  /** The redirect URI this sign-in registered and authorized with; the code exchange must name the same one. */
  redirect: string;
  label: string;
  /** The catalogue's `scopes`, when the connector narrows its request. */
  scopes: string[] | null;
  session: Session;
  provider: SessionProvider;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  done: boolean;
  onResult: (outcome: McpSignInOutcome) => Promise<{ ok: boolean; message?: string } | void> | void;
}

export interface McpSignInOptions {
  /** Where the browser comes back to. A function, because the daemon's port is known only once it listens. */
  redirectUri: string | (() => string);
  /**
   * The https hand-back page, `https://www.lobstack.ai/oauth/mcp/callback`,
   * for a connector whose server refuses a loopback redirect. Null or absent:
   * such a connector cannot be signed in to from this build, and says so.
   */
  httpsRedirectUri?: string | null;
  fetch?: FetchLike;
  now?: () => number;
  ttlMs?: number;
}

/** Only an https page is opened in somebody's browser -- or plain http on this machine, for a local server. */
function openable(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]');
}

/*
 * THE HTTPS HAND-BACK.
 *
 * For a server that will only register an https redirect, the sign-in
 * registers lobstack.ai's hand-back page (src/lib/mcp-callback.ts in the site
 * repo) and the browser goes there with `code` and `state`. That page sends
 * them on to http://127.0.0.1:<port>/oauth/mcp/callback -- this daemon's own
 * callback route, the same one every other sign-in uses -- and it learns the
 * port from the state, because the page keeps nothing and asks nothing.
 *
 * So the state for such a sign-in is `<port>.<32 random bytes, base64url>`.
 * Nothing else changes, and nothing else needs to:
 *
 *   - The whole string is still the single-use, ten-minute key this daemon
 *     looks the sign-in up by. A state it did not mint -- a different port, a
 *     different nonce -- finds nothing and is refused.
 *   - The code is still redeemed with the PKCE verifier that never leaves
 *     this process, and with the same redirect URI it was issued for, so a
 *     code that went anywhere else is worth nothing there.
 *   - The page on lobstack.ai never sees the verifier, never holds a token,
 *     and can only ever send the browser to 127.0.0.1 (it builds the address
 *     itself from a port that must be a number).
 *
 * The port is not secret and is not signed. A signature made with a key that
 * ships inside the app proves nothing, and the page does not need to trust
 * the port: whatever it says, the code goes to this machine's loopback or
 * nowhere.
 */

/** The port the hand-back page will accept. Below 1024 it refuses, so a sign-in is refused here first. */
const HAND_BACK_PORT_MIN = 1024;
const HAND_BACK_PORT_MAX = 65535;

/** The loopback port in this daemon's own redirect URI, for the hand-back state. */
function handBackPort(loopback: string): number {
  let url: URL;
  try {
    url = new URL(loopback);
  } catch {
    throw new Error('This app has no sign-in address to come back to.');
  }
  const port = Number(url.port);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !Number.isInteger(port) || port < HAND_BACK_PORT_MIN || port > HAND_BACK_PORT_MAX) {
    throw new Error('This sign-in has to come back to the app on 127.0.0.1, on port 1024 or above.');
  }
  return port;
}

/** A `state` for a sign-in: random, and for the hand-back, prefixed with the port it must return to. */
export function signInState(handBackToPort: number | null): string {
  const nonce = randomBytes(32).toString('base64url');
  return handBackToPort === null ? nonce : `${handBackToPort}.${nonce}`;
}

export class McpSignIn {
  /** Keyed by `state`: the one thing the callback carries back. */
  private readonly pending = new Map<string, Pending>();
  private readonly now: () => number;

  constructor(private readonly opts: McpSignInOptions) {
    this.now = opts.now ?? Date.now;
    if (opts.httpsRedirectUri) {
      let url: URL | null = null;
      try {
        url = new URL(opts.httpsRedirectUri);
      } catch {
        /* refused below */
      }
      if (!url || !openable(url) || url.search || url.hash) {
        throw new Error('The https sign-in hand-back must be an https address with no query.');
      }
    }
  }

  get redirectUri(): string {
    return typeof this.opts.redirectUri === 'function' ? this.opts.redirectUri() : this.opts.redirectUri;
  }

  /**
   * Discover, register if needed, and build the authorization URL.
   *
   * `previous` is the connector's current sign-in, if it has one: its client
   * registration is reused when it was made for this server and this
   * redirect, so signing in again does not pile up registrations. Its tokens
   * are NOT reused -- "sign in again" means a fresh consent.
   */
  async start(
    input: {
      serverUrl: string;
      label: string;
      previous?: StoredOAuth | null;
      scopes?: readonly string[];
      /** Come back through the https hand-back page (catalogue `redirect: 'https'`). */
      httpsRedirect?: boolean;
      /** Say who this app is by address instead of registering it (catalogue `clientDoc`). */
      clientDoc?: boolean;
    },
    onResult: Pending['onResult'],
  ): Promise<{ claimId: string; url: string; expiresAt: string }> {
    let redirect: string;
    let state: string;
    /* On a cloud computer this app has an https address of its own, which every server takes. */
    if (input.httpsRedirect && !this.redirectUri.startsWith('https:')) {
      if (!this.opts.httpsRedirectUri) {
        throw new Error(`${input.label} only signs in through lobstack.ai’s secure sign-in page, and this build has none set.`);
      }
      redirect = this.opts.httpsRedirectUri;
      state = signInState(handBackPort(this.redirectUri));
    } else {
      redirect = this.redirectUri;
      state = signInState(null);
    }
    const claimId = `mcp_${randomBytes(9).toString('base64url')}`;
    const session: Session = {};
    const prev = input.previous;
    if (prev?.via === 'mcp' && prev.serverUrl === input.serverUrl && prev.redirectUri === redirect && prev.client) {
      session.client = prev.client;
      if (prev.discovery) session.discovery = prev.discovery;
    }

    let authorizationUrl: URL | null = null;
    const provider = new SessionProvider(session, redirect, state, (url) => {
      authorizationUrl = url;
    }, input.clientDoc ? new URL(MCP_CLIENT_DOC_PATH, redirect).href : undefined);
    /*
     * THE SCOPE, WHEN THE CATALOGUE NAMES ONE.
     *
     * Left to itself `auth()` asks for every scope the server's metadata lists,
     * and a sign-in that asks for everything is granted everything. Passing
     * `scope` makes the SDK use exactly this, for the registration and for the
     * authorization request both. `callback` then checks what came back.
     */
    const scopes = input.scopes?.length ? [...input.scopes] : null;
    try {
      await auth(provider, {
        serverUrl: input.serverUrl,
        ...(scopes ? { scope: scopes.join(' ') } : {}),
        ...(this.opts.fetch ? { fetchFn: this.opts.fetch } : {}),
      });
    } catch (err) {
      throw new Error(`${input.label} did not offer a sign-in this app can use: ${describe(err)}`);
    }
    const url = authorizationUrl as URL | null;
    if (!url) throw new Error(`${input.label} did not send a sign-in page.`);
    if (!openable(url)) throw new Error(`${input.label} sent a sign-in page that is not https.`);

    const entry: Pending = {
      claimId,
      state,
      serverUrl: input.serverUrl,
      redirect,
      label: input.label,
      scopes,
      session,
      provider,
      expiresAt: this.now() + (this.opts.ttlMs ?? MCP_SIGNIN_TTL_MS),
      timer: null,
      done: false,
      onResult,
    };
    entry.timer = setTimeout(() => {
      if (this.pending.get(state) !== entry) return;
      this.pending.delete(state);
      void this.finish(entry, { status: 'expired' });
    }, this.opts.ttlMs ?? MCP_SIGNIN_TTL_MS);
    entry.timer.unref?.();
    this.pending.set(state, entry);
    return { claimId, url: url.href, expiresAt: new Date(entry.expiresAt).toISOString() };
  }

  /**
   * The browser came back. Answers with the page to show it.
   *
   * The state is taken out of the table BEFORE anything else happens, so a
   * second request with the same state -- a reload, a replay, a link somebody
   * forwarded -- finds nothing, whatever the first one's outcome.
   */
  async callback(params: URLSearchParams): Promise<CallbackPage> {
    const state = params.get('state') ?? '';
    const entry = state ? this.pending.get(state) : undefined;
    if (!entry) {
      return {
        status: 400,
        title: 'This link has been used',
        message: 'It was used already, it ran out, or it didn’t start in this Lobstack. Go back to Lobstack and connect it again.',
      };
    }
    this.pending.delete(state);
    if (entry.timer) clearTimeout(entry.timer);

    if (this.now() >= entry.expiresAt) {
      await this.finish(entry, { status: 'expired' });
      return { status: 400, title: 'That took too long', message: 'It ended to keep you safe. Go back to Lobstack and connect it again.', company: entry.label };
    }

    const denied = params.get('error');
    if (denied) {
      const why = (params.get('error_description') ?? denied).replace(/\s+/g, ' ').slice(0, 200);
      await this.finish(entry, { status: 'error', message: `${entry.label} did not grant access (${why}).` });
      return { status: 400, title: 'Not connected', message: `${entry.label} didn’t give Lobstack access. Nothing was connected, and you can close this page.`, company: entry.label };
    }
    const code = params.get('code');
    if (!code) {
      await this.finish(entry, { status: 'error', message: `${entry.label} came back without a code.` });
      return { status: 400, title: 'Not connected', message: 'The answer came back incomplete. Go back to Lobstack and connect it again.', company: entry.label };
    }

    try {
      await auth(entry.provider, {
        serverUrl: entry.serverUrl,
        authorizationCode: code,
        ...(this.opts.fetch ? { fetchFn: this.opts.fetch } : {}),
      });
    } catch (err) {
      const message = `${entry.label} refused the sign-in: ${describe(err)}`;
      await this.finish(entry, { status: 'error', message });
      return { status: 400, title: 'Not connected', message, company: entry.label };
    }
    const tokens = entry.session.tokens;
    if (!tokens?.access_token) {
      await this.finish(entry, { status: 'error', message: `${entry.label} sent no access token.` });
      return { status: 400, title: 'Not connected', message: `${entry.label} sent no access token.`, company: entry.label };
    }
    if (entry.scopes) {
      const problem = scopeProblem(tokens.scope, entry.scopes, entry.label);
      if (problem) {
        // The token is dropped here: it lived only in this session's memory.
        delete entry.session.tokens;
        await this.finish(entry, { status: 'error', message: problem });
        return { status: 400, title: 'Not connected', message: problem, company: entry.label };
      }
    }
    const oauth: StoredOAuth = {
      v: 1,
      via: 'mcp',
      serverUrl: entry.serverUrl,
      ...(entry.scopes ? { scopes: entry.scopes } : {}),
      ...(entry.session.client ? { client: entry.session.client } : {}),
      redirectUri: entry.redirect,
      ...(entry.session.discovery ? { discovery: entry.session.discovery } : {}),
      tokens,
      expiresAt: expiresAtFor(tokens, this.now()),
    };
    const saved = await this.finish(entry, { status: 'ready', oauth });
    if (saved && saved.ok === false) {
      return { status: 500, title: 'Not connected', message: saved.message ?? 'It couldn’t be saved. Go back to Lobstack and connect it again.', company: entry.label };
    }
    return { status: 200, title: `${entry.label} is connected`, message: 'Go back to Lobstack. It’s ready there, and you can close this page.', company: entry.label };
  }

  cancel(claimId: string): boolean {
    for (const [state, entry] of this.pending) {
      if (entry.claimId !== claimId) continue;
      this.pending.delete(state);
      entry.done = true;
      if (entry.timer) clearTimeout(entry.timer);
      return true;
    }
    return false;
  }

  stopAll(): void {
    for (const entry of [...this.pending.values()]) this.cancel(entry.claimId);
  }

  /** How many are waiting. For tests. */
  get inFlight(): number {
    return this.pending.size;
  }

  private async finish(entry: Pending, outcome: McpSignInOutcome): Promise<{ ok: boolean; message?: string } | void> {
    if (entry.done) return;
    entry.done = true;
    try {
      return (await entry.onResult(outcome)) ?? undefined;
    } catch (err) {
      return { ok: false, message: describe(err) };
    }
  }
}

/** The page the browser ends on (arrival.ts). */
export const callbackHtml = (page: CallbackPage): string => arrivalHtml({ title: page.title, message: page.message, ok: page.status < 300, company: page.company ?? null });
