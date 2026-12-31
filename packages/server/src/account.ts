import { createHash } from 'node:crypto';
import {
  CLOUD_HOST,
  parseDevice,
  parseDevices,
  parseCloud,
  parseMe,
  type AccountView,
  type CloudView,
  type DeviceView,
  type DevicesList,
} from '@harness/core';
import { lobstackDeviceHeaders } from './device.js';
import { log } from './logger.js';
import { DEFAULT_LOBSTACK_BASE_URL } from './providers.js';
import type { MaybePromise } from './serial.js';

/*
 * WHO YOU ARE ON LOBSTACK, AND WHICH DEVICES ARE YOURS.
 *
 * Phase 0 of "Lobstack everywhere". The contract is
 * `claude/2026-12-02-phase0-accounts-devices-spec.md`: `GET /api/v1/me` and
 * `/api/v1/devices` on lobstack.ai, read with the key from Log In with
 * Lobstack. The daemon asks `/me` on start, after a sign-in, hourly, and
 * when a window asks again after an offline answer; it keeps the last answer
 * and tells every window when it changes.
 *
 * THREE ANSWERS THAT ARE NOT AN ACCOUNT, AND WHAT EACH DOES
 *
 *   404 / 405   the site has no `/me` yet. Today's lobstack.ai, until the
 *               website half ships. "Unavailable", said once in the log at
 *               info, never as an error, and the app works exactly as before.
 *   offline     no answer, a timeout, a 5xx. The last account stays on
 *               screen, marked offline, and the next ask tries again.
 *   any other 401, or a 403
 *               the key is refused: a login that ran out, or a pasted key that is
 *               nobody's account. "again": the window says to Log In again. It
 *               used to look like a site that wouldn't say, so the app showed
 *               "Not logged in" beside "Log Out" (Brandon, 2026-12-28). The key
 *               stays, because a pasted one may still run models.
 *   401 key_revoked
 *               this device was logged out from another one (or the key was
 *               revoked in the Console). The key is dead everywhere, so this
 *               computer signs out the way Log Out does, and the window shows
 *               the signed-out state instead of failing the next run.
 */

/** How often `/me` is asked while the daemon runs. */
export const ACCOUNT_REFRESH_MS = 60 * 60_000;
/** An offline answer older than this is asked again when a window asks. */
const RETRY_AFTER_MS = 60_000;
const TIMEOUT_MS = 15_000;
/** Making a cloud computer sends its agents. */
const SEND_TIMEOUT_MS = 60_000;

export interface AccountSite {
  /** `https://www.lobstack.ai`, or a staging host. */
  baseUrl: string;
  apiKey: string;
}

export interface AccountServiceOptions {
  /** The Lobstack sign-in on this computer, read fresh each time; null when there is none. */
  site: () => MaybePromise<AccountSite | null>;
  /** Every window, told when the view changes. */
  onChange: (view: AccountView) => void;
  /** The key was revoked: sign out the way Log Out does. */
  onRevoked: () => Promise<void>;
  fetch?: typeof fetch;
  now?: () => number;
  intervalMs?: number;
}

/** What one call came back as. */
type Answer =
  | { kind: 'ok'; status: number; body: unknown }
  | { kind: 'missing' }
  | { kind: 'offline' }
  | { kind: 'revoked' }
  | { kind: 'refused'; status: number; code?: string; message: string };

/** Thrown by rename and revoke, with the sentence to show. */
export class AccountError extends Error {
  constructor(
    readonly reason: 'signed-out' | 'offline' | 'unavailable' | 'refused',
    message: string,
  ) {
    super(message);
    this.name = 'AccountError';
  }
}

export const OFFLINE_SENTENCE = 'Can’t reach Lobstack right now.';

export class AccountService {
  private view: AccountView = { status: 'signed-out', account: null, checkedAt: null };
  /** Which key the view belongs to: a hash, never the key. */
  private keyId = '';
  private lastAsk = 0;
  private inflight: Promise<AccountView> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private saidMissing = false;
  private revoking: Promise<void> | null = null;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: AccountServiceOptions) {
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /** The last answer, adjusted for a sign-in that changed since. */
  async current(): Promise<AccountView> {
    const site = await this.opts.site();
    if (!site) this.set({ status: 'signed-out', account: null, checkedAt: null }, '');
    else if (keyId(site.apiKey) !== this.keyId) this.set({ status: 'unavailable', account: null, checkedAt: null }, keyId(site.apiKey));
    return this.view;
  }

  /** After a sign-in, a pasted key or a Log Out: the view follows the key now, and a new key is asked about. */
  async keyChanged(): Promise<void> {
    const before = this.keyId;
    const view = await this.current();
    if (view.status !== 'signed-out' && this.keyId !== before) void this.refresh();
  }

  /** Whether `id` is this computer's own device row. */
  async isCurrentDevice(id: string): Promise<boolean> {
    const known = (await this.current()).account?.deviceId;
    if (known) return known === id;
    const list = await this.listDevices();
    return list.devices.some((d) => d.id === id && d.current);
  }

  /** For `account.get { refresh }`: ask again only when the answer is stale or was offline. */
  async get(refresh = false): Promise<AccountView> {
    const view = await this.current();
    const stale = this.now() - this.lastAsk > (view.status === 'offline' ? RETRY_AFTER_MS : this.opts.intervalMs ?? ACCOUNT_REFRESH_MS);
    if (refresh && view.status !== 'signed-out' && (stale || view.checkedAt === null)) return this.refresh();
    return view;
  }

  /** Ask `/me` now. Concurrent asks share one request. Never throws. */
  refresh(): Promise<AccountView> {
    this.inflight ??= this.ask().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  start(): void {
    void this.refresh();
    if (this.timer) return;
    this.timer = setInterval(() => void this.refresh(), this.opts.intervalMs ?? ACCOUNT_REFRESH_MS);
    (this.timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async listDevices(): Promise<DevicesList> {
    const site = await this.opts.site();
    if (!site) return { status: 'signed-out', devices: [] };
    const answer = await this.call(site, 'GET', '/api/v1/devices');
    if (answer.kind === 'ok') {
      const devices = parseDevices(answer.body);
      if (devices) return { status: 'ready', devices };
      return { status: 'unavailable', devices: [] };
    }
    if (answer.kind === 'revoked') return { status: 'signed-out', devices: [] };
    return { status: answer.kind === 'offline' ? 'offline' : 'unavailable', devices: [] };
  }

  async renameDevice(id: string, name: string): Promise<DeviceView> {
    const answer = await this.mutate('PATCH', id, { name });
    const device = answer.kind === 'ok' ? parseDevice(unwrapDevice(answer.body)) : null;
    // A site that renamed and said nothing useful back: the row as asked.
    const renamed = device ?? { id, kind: 'desktop', platform: 'web', name, appVersion: null, lastSeenAt: null, current: id === this.view.account?.deviceId };
    if (renamed.current || id === this.view.account?.deviceId) void this.refresh();
    return renamed;
  }

  /**
   * Revoke a device on the site. `current` says it was this computer, which
   * the caller then signs out locally whatever the site said -- revoking
   * this computer is Log Out, and Log Out must work offline.
   */
  async revokeDevice(id: string, isCurrent: boolean): Promise<void> {
    try {
      await this.mutate('DELETE', id);
    } catch (err) {
      if (!isCurrent) throw err;
      log().info('account', 'this computer logged out locally; the site did not confirm the revoke', {
        reason: err instanceof AccountError ? err.reason : 'error',
      });
    }
  }

  /** This person's cloud computer, asked now. Never throws. */
  async cloud(): Promise<CloudView> {
    const site = await this.opts.site();
    const none = (status: CloudView['status']): CloudView => ({ status, computer: null, offer: null, openUrl: openUrl(site) });
    if (!site) return none('signed-out');
    const answer = await this.call(site, 'GET', CLOUD_PATH);
    switch (answer.kind) {
      case 'ok': {
        const view = parseCloud(answer.body);
        return view ? { ...view, openUrl: openUrl(site) } : none('unavailable');
      }
      case 'offline':
        return none('offline');
      case 'revoked':
        return none('signed-out');
      case 'refused':
        return none(answer.status === 401 || answer.status === 403 ? 'again' : 'unavailable');
      default:
        return none('unavailable');
    }
  }

  /** Make it. `agents` is an agents file: rules and settings, never a key. Lobstack makes none for a person who hasn't agreed to who hosts it. */
  async createCloud(name: string, agents: string | null, agreed = false): Promise<CloudView> {
    const site = await this.opts.site();
    if (!site) throw new AccountError('signed-out', 'Log In with Lobstack first.');
    const answer = await this.call(site, 'POST', CLOUD_PATH, { name, ...(agents ? { agents } : {}), ...(agreed ? { agreed: CLOUD_HOST.id } : {}) }, SEND_TIMEOUT_MS);
    if (answer.kind === 'missing') throw new AccountError('unavailable', 'Lobstack Cloud isn’t open to you yet.');
    if (answer.kind === 'revoked') throw new AccountError('signed-out', 'This computer was logged out. Log In again.');
    /* They have one, made in another window or by a try whose answer was lost: that one is shown. */
    if (answer.kind === 'refused' && answer.code !== 'cloud_has_one') throw new AccountError('refused', answer.message);
    const view = await this.cloud();
    /* No answer, but it may have been made. */
    if (answer.kind === 'offline' && !view.computer) throw new AccountError('offline', OFFLINE_SENTENCE);
    return view;
  }

  private async mutate(method: 'PATCH' | 'DELETE', id: string, body?: unknown): Promise<Answer & { kind: 'ok' }> {
    const site = await this.opts.site();
    if (!site) throw new AccountError('signed-out', 'Log In with Lobstack first.');
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new AccountError('refused', 'That is not one of your devices.');
    const answer = await this.call(site, method, `/api/v1/devices/${encodeURIComponent(id)}`, body);
    if (answer.kind === 'ok') return answer;
    if (answer.kind === 'offline') throw new AccountError('offline', OFFLINE_SENTENCE);
    if (answer.kind === 'missing') throw new AccountError('unavailable', 'Lobstack can’t manage devices yet. Update later.');
    if (answer.kind === 'revoked') throw new AccountError('signed-out', 'This computer was logged out. Log In again.');
    throw new AccountError('refused', answer.message);
  }

  private async ask(): Promise<AccountView> {
    const site = await this.opts.site();
    if (!site) return this.set({ status: 'signed-out', account: null, checkedAt: null }, '');
    const id = keyId(site.apiKey);
    this.lastAsk = this.now();
    const answer = await this.call(site, 'GET', '/api/v1/me');
    // Signed out, or into another account, while the request was out.
    const after = await this.opts.site();
    if (!after || keyId(after.apiKey) !== id) return this.current();

    const kept = id === this.keyId ? this.view.account : null;
    switch (answer.kind) {
      case 'ok': {
        const account = parseMe(answer.body);
        if (account) return this.set({ status: 'ready', account, checkedAt: new Date(this.now()).toISOString() }, id);
        return this.set({ status: 'unavailable', account: kept, checkedAt: this.view.checkedAt }, id);
      }
      case 'missing':
        if (!this.saidMissing) {
          this.saidMissing = true;
          log().info('account', 'lobstack.ai has no /api/v1/me yet; account details are unavailable', { base: site.baseUrl });
        }
        return this.set({ status: 'unavailable', account: null, checkedAt: null }, id);
      case 'offline':
        return this.set({ status: 'offline', account: kept, checkedAt: id === this.keyId ? this.view.checkedAt : null }, id);
      case 'revoked':
        return this.view;
      case 'refused':
        if (answer.status === 401 || answer.status === 403) {
          if (this.view.status !== 'again') log().warn('account', 'lobstack.ai refused this computer\'s key; it needs Log In again', { status: answer.status, code: answer.code });
          return this.set({ status: 'again', account: kept, checkedAt: new Date(this.now()).toISOString() }, id);
        }
        return this.set({ status: 'unavailable', account: kept, checkedAt: id === this.keyId ? this.view.checkedAt : null }, id);
      default:
        return this.set({ status: 'unavailable', account: kept, checkedAt: id === this.keyId ? this.view.checkedAt : null }, id);
    }
  }

  private async call(site: AccountSite, method: string, path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<Answer> {
    const base = site.baseUrl.replace(/\/+$/, '');
    let res: Response;
    try {
      res = await this.doFetch(`${base}${path}`, {
        method,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${site.apiKey}`,
          accept: 'application/json',
          ...lobstackDeviceHeaders(),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { kind: 'offline' };
    }
    let json: unknown = null;
    try {
      json = res.status === 204 ? null : await res.json();
    } catch {
      /* an HTML 404 page, or no body */
    }
    if (res.ok) return { kind: 'ok', status: res.status, body: json };
    if (res.status === 404 || res.status === 405) {
      // The site's own JSON error about one device: it is not (or no longer) on this account. Anything
      // else -- Next's HTML page -- is a route that is not there yet.
      if (path.startsWith('/api/v1/devices/') && errorMessage(json)) {
        return { kind: 'refused', status: res.status, message: 'That device is not on your account any more.' };
      }
      return { kind: 'missing' };
    }
    if (res.status === 401 && errorCode(json) === 'key_revoked') {
      this.revoked();
      return { kind: 'revoked' };
    }
    if (errorCode(json) === 'cloud_not_ready') return { kind: 'missing' };
    if (res.status >= 500 || res.status === 429) return { kind: 'offline' };
    return { kind: 'refused', status: res.status, code: errorCode(json), message: errorMessage(json) || `Lobstack refused that (HTTP ${res.status}).` };
  }

  /** Once per revoked key: sign out, then tell every window. */
  private revoked(): void {
    if (this.revoking) return;
    log().info('account', 'the Lobstack key was revoked on lobstack.ai; signing out on this computer');
    this.revoking = this.opts
      .onRevoked()
      .catch((err: unknown) => log().warn('account', 'could not sign out after the key was revoked', { err }))
      .finally(() => {
        this.revoking = null;
        return this.current();
      });
  }

  private set(next: AccountView, id: string): AccountView {
    const changed = JSON.stringify(next) !== JSON.stringify(this.view) || id !== this.keyId;
    this.view = next;
    this.keyId = id;
    if (changed) this.opts.onChange(next);
    return next;
  }
}

const CLOUD_PATH = '/api/v1/cloud/computers';
const openUrl = (site: AccountSite | null): string => `${(site?.baseUrl ?? DEFAULT_LOBSTACK_BASE_URL).replace(/\/+$/, '')}/cloud`;

function keyId(apiKey: string): string {
  return apiKey ? createHash('sha256').update(apiKey).digest('hex').slice(0, 16) : '';
}

function errorCode(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const code = (json as { code?: unknown }).code;
  return typeof code === 'string' ? code.toLowerCase() : '';
}

function errorMessage(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const e = (json as { error?: unknown }).error;
  return typeof e === 'string' ? e.slice(0, 200) : '';
}

function unwrapDevice(body: unknown): unknown {
  return body && typeof body === 'object' && 'device' in body ? (body as { device: unknown }).device : body;
}
