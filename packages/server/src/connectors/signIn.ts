import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  isOAuthProvider,
  oauthConfirmCode,
  type OAuthProvider,
  type RelayPoll,
  type RelayToken,
} from '@harness/core';
import { cleanEnv, run } from '../git.js';
import { MCP_OAUTH_KEY, expiresAtFor, writeStoredOAuth } from './mcpAuth.js';

/*
 * SIGNING IN TO A CONNECTOR FROM THE APP.
 *
 * Three ways, so nobody has to find a settings page and paste a token:
 *
 *   - The relay (GitHub, Slack, Notion, Linear): one click, the person's own
 *     browser, a code on both screens to compare. See core/oauth.ts for the
 *     protocol and why the claim never leaves this process.
 *   - The GitHub CLI: if `gh` is signed in on this machine, its token.
 *   - A website, for a bot's built-in browser: a real window on its profile.
 *
 * Nothing here stores anything. A token that arrives is handed to the same
 * path `connector.add` / `connector.update` use, which puts it in the vault.
 */

export const POLL_MS = 3000;
export const CLAIM_TTL_MS = 10 * 60_000;
const PROVIDERS_TTL_MS = 5 * 60_000;

export type SignInOutcome =
  | { status: 'ready'; token: RelayToken }
  | { status: 'error'; message: string }
  | { status: 'expired' };

interface Pending {
  claim: string;
  kind: OAuthProvider;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  done: boolean;
}

export interface RelayOptions {
  /** The relay origin, `https://www.lobstack.ai`. Null disables one-click sign-in. */
  relay: string | null;
  fetch?: typeof fetch;
  now?: () => number;
  pollMs?: number;
  ttlMs?: number;
}

/**
 * The relay origin to use: the product's, unless an environment override
 * names another -- https anywhere, or plain http on this machine for a relay
 * under development.
 */
export function relayOrigin(fromProduct: string | null, env = process.env.HARNESS_OAUTH_RELAY): string | null {
  const raw = (env ?? '').trim().replace(/\/+$/, '');
  if (raw) {
    if (/^https:\/\/[^/\s]+$/.test(raw) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(raw)) return raw;
    return null;
  }
  return fromProduct;
}

/**
 * Apps whose keys are on lobstack.ai and that stay off here until they are safe to use.
 *
 * QuickBooks: Intuit's terms (in force 2026-12-12) let a customer's books reach
 * an AI company only when it has agreed in writing to Intuit's limits. Nothing
 * here keeps them from a person's own ChatGPT or Claude plan yet, in the run
 * itself, in the side jobs or in what one agent tells another. Take it out of
 * this set when that is built. `LOBSTACK_TRY=quickbooks` is for our own test
 * with Intuit's made-up company.
 */
const HELD: ReadonlySet<OAuthProvider> = new Set<OAuthProvider>(['quickbooks']);
const offered = (p: OAuthProvider): boolean => !HELD.has(p) || (process.env.LOBSTACK_TRY ?? '').split(',').includes(p);

export class RelaySignIn {
  private readonly pending = new Map<string, Pending>();
  private cached: { at: number; providers: OAuthProvider[] } | null = null;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: RelayOptions) {
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  get relay(): string | null {
    return this.opts.relay;
  }

  /**
   * Which providers the relay has apps for. A button is only shown for these,
   * so a relay not yet configured for Linear offers no Linear button -- rather
   * than one that opens a page saying so. Empty on any failure: the token
   * fields are still there.
   */
  async providers(): Promise<OAuthProvider[]> {
    if (!this.opts.relay) return [];
    if (this.cached && this.now() - this.cached.at < PROVIDERS_TTL_MS) return this.cached.providers;
    try {
      const res = await this.doFetch(`${this.opts.relay}/api/oauth/providers`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      const body = res.ok ? ((await res.json()) as { providers?: unknown }) : {};
      const list = Array.isArray(body.providers) ? body.providers.filter((p): p is OAuthProvider => typeof p === 'string' && isOAuthProvider(p) && offered(p)) : [];
      this.cached = { at: this.now(), providers: list };
      return list;
    } catch {
      return [];
    }
  }

  /**
   * Start a sign-in. Returns the page to open and the code the page will
   * show; `onResult` is called exactly once -- with the token, an error, or
   * expiry.
   */
  start(
    kind: OAuthProvider,
    onResult: (outcome: SignInOutcome) => void | Promise<void>,
  ): { claimId: string; url: string; code: string; expiresAt: string } {
    if (!this.opts.relay) throw new Error('One-click sign-in is not available in this build.');
    const claim = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(claim).digest('hex');
    const claimId = `sgn_${randomBytes(9).toString('base64url')}`;
    const entry: Pending = { claim, kind, expiresAt: this.now() + (this.opts.ttlMs ?? CLAIM_TTL_MS), timer: null, done: false };
    this.pending.set(claimId, entry);

    const finish = (outcome: SignInOutcome): void => {
      if (entry.done) return;
      entry.done = true;
      if (entry.timer) clearTimeout(entry.timer);
      this.pending.delete(claimId);
      void Promise.resolve(onResult(outcome)).catch(() => undefined);
    };

    const tick = async (): Promise<void> => {
      if (entry.done) return;
      if (this.now() >= entry.expiresAt) return finish({ status: 'expired' });
      let answer: RelayPoll | null = null;
      try {
        const res = await this.doFetch(`${this.opts.relay}/api/oauth/poll`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ claim }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok || res.status === 404 || res.status === 410) answer = (await res.json()) as RelayPoll;
      } catch {
        // The network blinked. The claim is still good; try again next tick.
      }
      if (entry.done) return;
      if (answer?.status === 'ready' && answer.token?.access_token) return finish({ status: 'ready', token: answer.token });
      if (answer?.status === 'error') return finish({ status: 'error', message: answer.error || 'The sign-in did not complete.' });
      if (answer?.status === 'expired') return finish({ status: 'expired' });
      entry.timer = setTimeout(() => void tick(), this.opts.pollMs ?? POLL_MS);
    };
    entry.timer = setTimeout(() => void tick(), this.opts.pollMs ?? POLL_MS);

    return {
      claimId,
      url: `${this.opts.relay}/api/oauth/${kind}/start?claim=${hash}`,
      code: oauthConfirmCode(hash),
      expiresAt: new Date(entry.expiresAt).toISOString(),
    };
  }

  cancel(claimId: string): boolean {
    const entry = this.pending.get(claimId);
    if (!entry) return false;
    entry.done = true;
    if (entry.timer) clearTimeout(entry.timer);
    this.pending.delete(claimId);
    return true;
  }

  stopAll(): void {
    for (const id of [...this.pending.keys()]) this.cancel(id);
  }
}

/* ------------------------------------------------------------------ */
/* Turning a token into connector fields                               */
/* ------------------------------------------------------------------ */

/**
 * The connector's fields for a token, per provider -- the same keys the
 * catalog's token form uses, so the result is indistinguishable from a
 * pasted token. GitHub also learns whose it is, for the `owner` field.
 */
export async function fieldsForToken(
  kind: OAuthProvider,
  token: RelayToken,
  doFetch: typeof fetch = fetch,
): Promise<{ config: Record<string, unknown>; secrets: Record<string, string> }> {
  switch (kind) {
    case 'github': {
      let owner: string | undefined;
      try {
        const res = await doFetch('https://api.github.com/user', {
          headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobstack-app' },
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) owner = ((await res.json()) as { login?: string }).login;
      } catch {
        // The token is still good; the owner field is a convenience.
      }
      return { config: owner ? { owner } : {}, secrets: { token: token.access_token } };
    }
    case 'slack':
      return { config: token.team_id ? { teamId: token.team_id } : {}, secrets: { botToken: token.access_token } };
    case 'notion':
      return { config: {}, secrets: { apiKey: token.access_token } };
    case 'linear':
      return { config: {}, secrets: { apiKey: token.access_token } };
    /*
     * Google and Canva go to hosted MCP servers, not to a package reading an
     * environment variable, so their token is stored the way a standard MCP
     * sign-in is: one sign-in record under `mcpOAuth`, read by the same
     * recipe (manager.ts `hostedRecipe`) that sends it as a bearer token.
     * `via: 'relay'` because only the relay holds the client secret needed to
     * renew it, so renewal goes through lobstack.ai's refresh route
     * (mcpAuth.ts `refreshThroughRelay`), named by `relayProvider`.
     */
    default:
      // Everyone else has a hosted MCP server that takes the token as it is, or an API ours calls with it (builtin/rest.ts).
      return { config: {}, secrets: { [MCP_OAUTH_KEY]: relayOAuth(token, kind) } };
  }
}

/** A relay token as a stored sign-in record. */
export function relayOAuth(token: RelayToken, relayProvider?: OAuthProvider, now = Date.now()): string {
  const tokens = {
    access_token: token.access_token,
    token_type: 'Bearer',
    ...(token.refresh_token ? { refresh_token: token.refresh_token } : {}),
    ...(typeof token.expires_in === 'number' ? { expires_in: token.expires_in } : {}),
    ...(token.scope ? { scope: token.scope } : {}),
  };
  return writeStoredOAuth({
    v: 1,
    via: 'relay',
    ...(relayProvider ? { relayProvider } : {}),
    tokens,
    expiresAt: expiresAtFor(tokens, now),
    ...(token.realm_id ?? token.instance_url ? { company: token.realm_id ?? token.instance_url } : {}),
    ...(token.sandbox ? { sandbox: true as const } : {}),
  });
}

/** Linear takes a personal key bare and an OAuth token as `Bearer`. */
export function linearAuthorization(key: string): string {
  const k = key.trim();
  if (/^bearer\s/i.test(k)) return k;
  return k.startsWith('lin_oauth_') ? `Bearer ${k}` : k;
}

/* ------------------------------------------------------------------ */
/* The GitHub CLI                                                      */
/* ------------------------------------------------------------------ */

export type GhToken = { ok: true; token: string } | { ok: false; reason: 'missing' | 'signed_out' | 'scopes'; message: string };

/**
 * The token `gh` is signed in with, if it can push.
 *
 * Run with a clean environment (no inherited GITHUB_TOKEN deciding the
 * answer) and a short timeout -- `gh` has been known to wait on a keychain
 * prompt. The scopes are checked against GitHub rather than trusted, because
 * a fine-grained token prints no scopes at all.
 */
export async function ghCliToken(doFetch: typeof fetch = fetch): Promise<GhToken> {
  const res = await run('gh', ['auth', 'token', '--hostname', 'github.com'], {
    timeoutMs: 5000,
    env: { ...cleanEnv(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
  });
  if (res.code === null && /ENOENT|not found/i.test(res.stderr)) {
    return { ok: false, reason: 'missing', message: 'The GitHub CLI isn’t installed on this computer.' };
  }
  const token = res.stdout.trim();
  if (!res.ok || !token) {
    return { ok: false, reason: 'signed_out', message: 'The GitHub CLI isn’t signed in. Run `gh auth login`, then try again.' };
  }
  try {
    const check = await doFetch('https://api.github.com/user', {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobstack-app' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!check.ok) return { ok: false, reason: 'signed_out', message: 'GitHub refused the CLI’s token. Run `gh auth login` again.' };
    const scopes = (check.headers.get('x-oauth-scopes') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    // Classic tokens list scopes; fine-grained ones list none and are judged by use.
    if (scopes.length > 0 && !scopes.includes('repo')) {
      return {
        ok: false,
        reason: 'scopes',
        message: 'The CLI’s token can’t reach private repositories. Run `gh auth refresh -s repo`, then try again.',
      };
    }
  } catch {
    // Offline: take the token; the connector's own test will say if it works.
  }
  return { ok: true, token };
}

/* ------------------------------------------------------------------ */
/* A bot's browser                                                     */
/* ------------------------------------------------------------------ */

const windows = new Map<string, ChildProcess>();

/**
 * Open the sign-in window for one bot's browser profile.
 *
 * The browser server is started in its `--signin` mode with exactly the
 * arguments the bot's own server gets, so the window opens on the directory
 * the bot reads -- the invariant browser/src/config.ts exists to hold. One
 * window per profile: Chromium locks a profile, and a second would fail.
 */
export function openBrowserSignIn(
  spec: { command: string; args: string[]; env?: Record<string, string> },
  profileKey: string,
  url: string,
  onExit: (ok: boolean, detail: string) => void,
): void {
  if (windows.has(profileKey)) throw new Error('A sign-in window is already open for this agent.');
  const target = /^[a-z][a-z0-9+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  if (!/^https?:\/\//i.test(target)) throw new Error('Sign in needs a web address.');
  const child = spawn(spec.command, [...spec.args, `--signin=${target}`], {
    env: { ...cleanEnv(), ...(spec.env ?? {}) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  windows.set(profileKey, child);
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => {
    if (stderr.length < 4000) stderr += d.toString('utf8');
  });
  // Only its own entry: one closed by closeBrowserSignIns may already have been replaced.
  const forget = (): void => {
    if (windows.get(profileKey) === child) windows.delete(profileKey);
  };
  child.on('error', (err) => {
    forget();
    onExit(false, err.message);
  });
  child.on('close', (code) => {
    forget();
    if (code === 0) return onExit(true, '');
    const line = stderr.split('\n').reverse().find((l) => /error|cannot|failed|lock/i.test(l)) ?? stderr.trim().split('\n').pop() ?? '';
    onExit(false, /ProcessSingleton|SingletonLock|already in use/i.test(stderr)
      ? 'The agent’s browser is open right now. Wait for its run to finish, then press Sign in again.'
      : /DISPLAY|headless|X server/i.test(stderr)
        ? 'This computer has no screen to open a browser window on.'
        : line.replace(/^\[harness-browser\]\s*/, '').slice(0, 300) || 'The sign-in window closed unexpectedly.');
  });
}

/**
 * Close the sign-in windows whose profile `matches` (a workspace's agents, as
 * it is deleted), or every one (the daemon stopping).
 *
 * A sign-in window's browser helper has no pipe to this process -- its stdin
 * is ignored -- so nothing else ever tells it to go: without this it outlived
 * the workspace whose agent it signed in, and the daemon too. On Windows the
 * whole tree goes (taskkill /T), since killing the helper alone would leave
 * its Chromium running.
 */
export function closeBrowserSignIns(matches: (profileKey: string) => boolean = () => true): number {
  let closed = 0;
  for (const [key, child] of [...windows]) {
    if (!matches(key)) continue;
    windows.delete(key);
    closed += 1;
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) continue;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      // The helper closes its browser on SIGTERM (browser/src/server.ts).
      child.kill('SIGTERM');
    }
  }
  return closed;
}

/** How many sign-in windows are open now. */
export function openBrowserSignIns(): number {
  return windows.size;
}
