import { createHash, randomBytes } from 'node:crypto';
import { hostname, platform, userInfo } from 'node:os';
import { deviceHeaderValue, oauthConfirmCode, type DeviceInfo } from '@harness/core';
import { log } from './logger.js';
import { rememberSecretForRedaction } from './vault.js';

/*
 * "SIGN IN WITH LOBSTACK" -- THE ENGINE'S OWN KEY, WITHOUT PASTING ONE.
 *
 * The contract is `lobstack/tasks/2026-09-28-lobbot-signin-contract.md`, and
 * it is the connector relay's shape (connectors/signIn.ts) pointed at the
 * Gateway's own site:
 *
 *   1. Make a random CLAIM and keep it. Tell the site only its SHA-256, and
 *      get back the page to open and the code that page will show.
 *   2. The person signs in (or signs up) in their own browser, checks the code
 *      matches the one in the app, and presses Connect.
 *   3. Poll with the CLAIM. The site hashes it, mints a key at that moment,
 *      hands it over once and forgets the row. Knowing the hash -- it was in a
 *      URL -- is not enough to collect the key.
 *
 * The code is derived from the hash on both sides by the same function. The
 * site's `user_code` is checked against ours rather than trusted: a site that
 * disagrees about the code is not a site to take a key from.
 *
 * Nothing here stores anything. A key that arrives is handed to the caller,
 * which stores it through the same path a pasted key takes.
 */

/** The contract's claim lifetime. The site says so too; this is the backstop. */
export const DEVICE_TTL_MS = 10 * 60_000;
/** Never poll faster than this, whatever the site asks for. */
export const MIN_INTERVAL_MS = 2000;
const DEFAULT_INTERVAL_MS = 3000;
/** Added per 429, up to MAX_INTERVAL_MS: the site rate-limits polls per IP. */
const SLOW_DOWN_MS = 2000;
const MAX_INTERVAL_MS = 15_000;

export type DeviceOutcome =
  | {
      status: 'ready';
      apiKey: string;
      orgName: string;
      credit: { usd: number; expiresAt: string } | null;
    }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'error'; message: string };

export interface DeviceStarted {
  claimId: string;
  url: string;
  code: string;
  expiresAt: string;
}

export interface DeviceSignInOptions {
  /** Sent as `client_version`. The daemon's own release. */
  clientVersion: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Test seam: a floor on the poll interval lower than the product's. */
  minIntervalMs?: number;
  ttlMs?: number;
}

interface Pending {
  claim: string;
  expiresAt: number;
  intervalMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  done: boolean;
  started: DeviceStarted;
}

/**
 * The origin the sign-in talks to, or null when `raw` cannot be one.
 *
 * https anywhere; plain http only on this machine, for a site under
 * development or a test. The claim travels in a request body and the key comes
 * back in a response body, so a cleartext hop across a network is refused
 * outright rather than warned about.
 */
export function deviceBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.origin === 'https://lobstack.ai') url.hostname = 'www.lobstack.ai';
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * What the site shows as "the device": this computer's name, tidied.
 *
 * The hostname, because that is the name a person recognises their machine by
 * in a list of keys ("Lobstack app — Brandons-MacBook-Pro"). Never a username or an
 * email: a hostname that IS the login name is swapped for the platform's name,
 * anything with an `@` is dropped, and the domain part of a fully qualified
 * name is cut. At most 64 characters, as the contract allows.
 */
export function friendlyDeviceName(
  host: string = safe(() => hostname(), ''),
  user: string = safe(() => userInfo().username, ''),
  os: NodeJS.Platform = platform(),
): string {
  const fallback = os === 'darwin' ? 'Mac' : os === 'win32' ? 'Windows PC' : os === 'linux' ? 'Linux computer' : 'This computer';
  let name = host.trim();
  if (name.includes('@')) name = '';
  name = name.replace(/\.(local|lan|home|localdomain)$/i, '');
  // `box.corp.example.com` -> `box`; a bare IP is not a name at all.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) name = '';
  else if (name.includes('.')) name = name.split('.')[0] ?? '';
  name = name.replace(/[^\p{L}\p{N} ._'’-]/gu, '').trim();
  if (!name || /^localhost$/i.test(name)) return fallback;
  if (user && name.toLowerCase() === user.trim().toLowerCase()) return fallback;
  return name.slice(0, 64);
}

function safe<T>(fn: () => T, otherwise: T): T {
  try {
    return fn();
  } catch {
    return otherwise;
  }
}

/** A readable reason from a non-2xx start, in the site's words when it gave some. */
async function startRefusal(res: Response): Promise<string> {
  if (res.status === 429) return 'Too many sign-in attempts from this network. Wait a minute, then try again.';
  let said = '';
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string') said = body.error.slice(0, 200);
  } catch {
    /* no body worth reading */
  }
  return said ? `Lobstack refused the sign-in: ${said}` : `Lobstack refused the sign-in (HTTP ${res.status}).`;
}

export class DeviceSignIn {
  private readonly pending = new Map<string, Pending>();
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: DeviceSignInOptions) {
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /**
   * Ask the site for a sign-in. Resolves with the page to open and the code
   * it will show; `onResult` is then called exactly once -- ready, denied,
   * expired or error -- unless the sign-in is cancelled first.
   *
   * Throws, with a sentence for the person, when the site cannot be reached,
   * refuses, or answers with a code that is not the one this claim produces.
   */
  async start(
    input: {
      baseUrl: string;
      deviceName: string;
      /**
       * This computer, for the device row the site makes on approve (Phase 0,
       * accounts and devices). Optional on the wire: a site from before it
       * ignores the field, and one after it makes the row on `/api/v1/me`.
       */
      device?: DeviceInfo;
    },
    onResult: (outcome: DeviceOutcome) => void | Promise<void>,
  ): Promise<DeviceStarted> {
    const base = deviceBaseUrl(input.baseUrl);
    if (!base) throw new Error(`Sign-in needs an https address for Lobstack, and “${input.baseUrl}” is not one.`);

    const claim = randomBytes(32).toString('base64url');
    const claimHash = createHash('sha256').update(claim, 'utf8').digest('hex');
    const code = oauthConfirmCode(claimHash);

    let res: Response;
    try {
      res = await this.doFetch(`${base}/api/device/start`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(input.device ? { 'x-lobstack-device': deviceHeaderValue(input.device) } : {}),
        },
        body: JSON.stringify({
          claim_hash: claimHash,
          // A wire value, not the display name, and it stays `lob-bot` after
          // the rename to Lobstack. It is the `DEVICE_CLIENTS` key the site
          // looks this client up by, fixed by the sign-in contract that 0.7.0
          // shipped. Changing it here breaks sign-in unless the site learned
          // the new key first; engineSignIn.test.ts pins it.
          client: 'lob-bot',
          client_version: this.opts.clientVersion,
          device_name: input.deviceName.slice(0, 64),
          ...(input.device
            ? {
                device: {
                  kind: input.device.kind,
                  platform: input.device.platform,
                  name: input.device.name.slice(0, 80),
                  appVersion: input.device.appVersion,
                },
              }
            : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new Error(`Could not reach Lobstack at ${base}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new Error(await startRefusal(res));

    let body: { user_code?: unknown; verification_url?: unknown; expires_in?: unknown; interval?: unknown };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new Error('Lobstack answered the sign-in with something that is not JSON.');
    }

    /*
     * The code both screens show is the whole defence against somebody else's
     * link, so a mismatch is not smoothed over: the person would be told to
     * compare two codes that were never going to agree.
     */
    if (body.user_code !== code) {
      log().warn('engine-sign-in', 'the site answered with a different confirmation code; refusing', {
        base,
        theirs: typeof body.user_code === 'string' ? body.user_code.slice(0, 16) : typeof body.user_code,
      });
      throw new Error('Lobstack answered with a confirmation code this app did not expect, so the sign-in was stopped. Try again, or update the app.');
    }

    // The page we open is on the site we asked, and names the hash we sent;
    // anything else is rebuilt from the contract rather than followed.
    const expected = `${base}/device?claim=${claimHash}`;
    let url = expected;
    if (typeof body.verification_url === 'string') {
      try {
        const given = new URL(body.verification_url);
        if (given.origin === new URL(base).origin && given.searchParams.get('claim') === claimHash) url = given.toString();
      } catch {
        /* keep the expected page */
      }
    }

    const ttl = Math.min(
      this.opts.ttlMs ?? DEVICE_TTL_MS,
      typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in * 1000 : Number.POSITIVE_INFINITY,
    );
    const floor = this.opts.minIntervalMs ?? MIN_INTERVAL_MS;
    const intervalMs = Math.max(
      floor,
      typeof body.interval === 'number' && body.interval > 0 ? body.interval * 1000 : DEFAULT_INTERVAL_MS,
    );

    const claimId = `dev_${randomBytes(9).toString('base64url')}`;
    const expiresAt = this.now() + ttl;
    const started: DeviceStarted = { claimId, url, code, expiresAt: new Date(expiresAt).toISOString() };
    const entry: Pending = { claim, expiresAt, intervalMs, timer: null, done: false, started };
    this.pending.set(claimId, entry);
    this.schedule(claimId, entry, base, onResult);

    return started;
  }

  private schedule(
    claimId: string,
    entry: Pending,
    base: string,
    onResult: (outcome: DeviceOutcome) => void | Promise<void>,
  ): void {
    const finish = (outcome: DeviceOutcome): void => {
      if (entry.done) return;
      entry.done = true;
      if (entry.timer) clearTimeout(entry.timer);
      this.pending.delete(claimId);
      void Promise.resolve(onResult(outcome)).catch(() => undefined);
    };

    const next = (): void => {
      entry.timer = setTimeout(() => void tick(), entry.intervalMs);
      // A sign-in nobody finishes must not keep the process alive.
      (entry.timer as { unref?: () => void }).unref?.();
    };

    const tick = async (): Promise<void> => {
      if (entry.done) return;
      if (this.now() >= entry.expiresAt) return finish({ status: 'expired' });
      let answer: Record<string, unknown> | null = null;
      try {
        const res = await this.doFetch(`${base}/api/device/poll`, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ claim: entry.claim }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 429) entry.intervalMs = Math.min(entry.intervalMs + SLOW_DOWN_MS, MAX_INTERVAL_MS);
        else if (res.ok) answer = (await res.json()) as Record<string, unknown>;
      } catch {
        // The network blinked. The claim is still good; try again next tick.
      }
      if (entry.done) return;

      const status = answer?.status;
      if (status === 'ready') {
        const apiKey = typeof answer?.api_key === 'string' ? answer.api_key.trim() : '';
        if (!apiKey || apiKey.length > 512 || /\s/.test(apiKey)) {
          return finish({ status: 'error', message: 'Lobstack said the sign-in was approved but sent no usable key. Try again.' });
        }
        // Before anything else can see it: from here on, every log line and
        // error body that contains it is scrubbed.
        rememberSecretForRedaction(apiKey);
        return finish({
          status: 'ready',
          apiKey,
          orgName: typeof answer?.org_name === 'string' ? answer.org_name.slice(0, 200) : '',
          credit: parseCredit(answer?.credit),
        });
      }
      if (status === 'denied') return finish({ status: 'denied' });
      if (status === 'expired') return finish({ status: 'expired' });
      next();
    };

    next();
  }

  /**
   * The sign-in still waiting, if there is one. A second window (or a second
   * button) that asks to sign in joins it rather than starting another: two
   * claims approved in two tabs would mint two keys, and only one is kept.
   */
  inFlight(): DeviceStarted | null {
    for (const entry of this.pending.values()) {
      if (!entry.done && this.now() < entry.expiresAt) return entry.started;
    }
    return null;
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

function parseCredit(raw: unknown): { usd: number; expiresAt: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as { usd?: unknown; expires_at?: unknown };
  if (typeof c.usd !== 'number' || !(c.usd > 0) || typeof c.expires_at !== 'string') return null;
  return { usd: c.usd, expiresAt: c.expires_at };
}
