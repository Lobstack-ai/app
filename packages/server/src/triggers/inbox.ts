/**
 * The trigger inbox: how a webhook reaches an app nothing on the internet can reach.
 *
 * lobstack.ai holds a public URL per inbox; whatever is POSTed there waits in
 * `trigger_events` on the site until this app collects it. Every call goes OUT
 * from this computer with the device key "Log In with Lobstack" stored --
 * the same outbound-only pattern as phone approvals. The wire contract is
 * docs/specs/trigger-inbox.md; `InboxClient` is a typed wrapper over those six
 * routes and nothing more, and `InboxPoller` decides when to call them.
 */

import { lobstackDeviceHeaders } from '../device.js';
import type { MaybePromise } from '../serial.js';

export class InboxHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'InboxHttpError';
  }
}

export interface InboxEvent {
  id: string;
  inbox_id: string;
  received_at: string;
  content_type: string;
  headers: Record<string, string>;
  body: string;
}

export interface InboxSummary {
  id: string;
  name: string;
  created_at: string;
  last_event_at: string | null;
  events_7d: number;
}

export interface InboxClientOptions {
  origin: string;
  apiKey: string;
  fetch?: typeof fetch;
  userAgent?: string;
}

export class InboxClient {
  readonly origin: string;
  private readonly key: string;
  private readonly fetchImpl: typeof fetch;
  private readonly ua: string;

  constructor(opts: InboxClientOptions) {
    this.origin = opts.origin.replace(/\/+$/, '');
    this.key = opts.apiKey;
    this.fetchImpl = opts.fetch ?? fetch;
    this.ua = opts.userAgent ?? 'lobstack-app';
  }

  private async call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, timeoutMs = 15_000): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await this.fetchImpl(`${this.origin}${path}`, {
      method,
      redirect: 'error',
      headers: {
        authorization: `Bearer ${this.key}`,
        'user-agent': this.ua,
        ...lobstackDeviceHeaders(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 204) return undefined as T;
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* no body */
    }
    if (!res.ok) {
      const b = (json ?? {}) as { error?: unknown; code?: unknown; message?: unknown };
      const code = typeof b.code === 'string' ? b.code : typeof b.error === 'string' ? b.error : 'http_error';
      throw new InboxHttpError(
        res.status,
        code,
        typeof b.message === 'string' ? b.message.slice(0, 300) : `lobstack.ai answered ${res.status}.`,
      );
    }
    return json as T;
  }

  /** A new inbox. `url` carries the token and is shown once; only its hash is kept on the site. */
  async createInbox(name: string): Promise<{ id: string; name: string; url: string }> {
    const made = await this.call<{ id?: unknown; name?: unknown; url?: unknown }>('POST', '/api/v1/triggers/inboxes', {
      name: name.slice(0, 80),
    });
    if (typeof made?.id !== 'string' || typeof made.url !== 'string') {
      throw new InboxHttpError(502, 'bad_response', 'lobstack.ai did not return an inbox.');
    }
    return { id: made.id, name: typeof made.name === 'string' ? made.name : name, url: made.url };
  }

  listInboxes(): Promise<InboxSummary[]> {
    return this.call('GET', '/api/v1/triggers/inboxes');
  }

  async rotate(inboxId: string): Promise<{ url: string }> {
    const out = await this.call<{ url?: unknown }>('POST', `/api/v1/triggers/inboxes/${encodeURIComponent(inboxId)}/rotate`, {});
    if (typeof out?.url !== 'string') throw new InboxHttpError(502, 'bad_response', 'lobstack.ai did not return a new address.');
    return { url: out.url };
  }

  remove(inboxId: string): Promise<void> {
    return this.call('DELETE', `/api/v1/triggers/inboxes/${encodeURIComponent(inboxId)}`);
  }

  async poll(waitS: number, after: string | null, signal?: AbortSignal): Promise<{ events: InboxEvent[]; cursor: string | null }> {
    const q = new URLSearchParams({ wait: String(waitS) });
    if (after) q.set('after', after);
    const out = await this.call<{ events?: unknown; cursor?: unknown }>(
      'GET',
      `/api/v1/triggers/events?${q.toString()}`,
      undefined,
      signal,
      (waitS + 20) * 1000,
    );
    const events = Array.isArray(out?.events) ? out.events.filter(isInboxEvent) : [];
    return { events, cursor: typeof out?.cursor === 'string' && out.cursor ? out.cursor : after };
  }

  ack(ids: string[]): Promise<unknown> {
    return this.call('POST', '/api/v1/triggers/events/ack', { ids });
  }
}

function isInboxEvent(value: unknown): value is InboxEvent {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.inbox_id !== 'string' || typeof v.received_at !== 'string') return false;
  if (typeof v.body !== 'string') v.body = v.body === null || v.body === undefined ? '' : String(v.body);
  if (typeof v.content_type !== 'string') v.content_type = '';
  const headers: Record<string, string> = {};
  if (v.headers && typeof v.headers === 'object') {
    for (const [k, h] of Object.entries(v.headers as Record<string, unknown>)) {
      if (typeof h === 'string') headers[k.toLowerCase()] = h;
    }
  }
  v.headers = headers;
  return true;
}

/* ------------------------------------------------------------------ */
/* The poller                                                          */
/* ------------------------------------------------------------------ */

/** Where an event went. `unknown`: no workspace here has that inbox -- leave it unacked. */
export type Stored = 'stored' | 'duplicate' | 'unknown';

export interface InboxPollerOptions {
  /** A client when signed in, null when not. Read before every poll. */
  client: () => MaybePromise<InboxClient | null>;
  /** True while at least one enabled trigger here reads an inbox. */
  wanted: () => boolean;
  /** Write one event to the workspace that owns its inbox. Must not throw for a bad body. */
  store: (event: InboxEvent) => Stored;
  /** Called after a batch was stored and acked, to handle what arrived. */
  handle: () => void;
  /** Seconds each long-poll may wait. The contract allows 25. */
  waitS?: number;
  /** For tests: how to wait between attempts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface InboxPollerStatus {
  polling: boolean;
  lastPollAt: string | null;
  problem: string | null;
}

const BACKOFF_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const IDLE_MS = 30_000;
const NOT_READY_MS = 10 * 60_000;

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    t.unref?.();
    function done(): void {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

/**
 * One loop for the install: the device key belongs to the person, not to a
 * workspace, so one long-poll collects every inbox they own.
 *
 * - It polls ONLY while there is something to poll for (an enabled trigger
 *   that reads an inbox) and someone signed in. Otherwise it makes no request
 *   at all, and waits to be poked or for half a minute.
 * - Every event is stored locally first and acknowledged after, so a crash in
 *   between is a repeat (refused by the store's primary key), never a loss.
 * - An event for an inbox this install does not know is left unacked: the
 *   same person may run the app on two computers, and it is the other one's.
 * - Errors back off, from two seconds to five minutes. A site that has not
 *   switched webhooks on yet (503 TRIGGERS_NOT_MIGRATED) is asked again in ten.
 */
export class InboxPoller {
  private running = false;
  private abort: AbortController | null = null;
  private wake: AbortController | null = null;
  private cursor: string | null = null;
  private failures = 0;
  private statusValue: InboxPollerStatus = { polling: false, lastPollAt: null, problem: null };
  private loopDone: Promise<void> | null = null;

  constructor(private readonly opts: InboxPollerOptions) {}

  status(): InboxPollerStatus {
    return { ...this.statusValue };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.abort = new AbortController();
    this.loopDone = this.loop().catch(() => undefined);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.abort?.abort();
    this.wake?.abort();
    await this.loopDone;
  }

  /** Something changed -- a trigger was made, someone signed in: look again now. */
  poke(): void {
    this.wake?.abort();
  }

  private async pause(ms: number): Promise<void> {
    this.wake = new AbortController();
    const signal = AbortSignal.any([this.wake.signal, this.abort!.signal]);
    await (this.opts.sleep ?? defaultSleep)(ms, signal);
  }

  /** One pass: poll once, store, ack, hand over. Exposed for tests. Returns the wait before the next. */
  async once(): Promise<number> {
    const client = await this.opts.client();
    if (!client || !this.opts.wanted()) {
      this.statusValue = { ...this.statusValue, polling: false, problem: client ? null : this.statusValue.problem };
      return IDLE_MS;
    }
    this.statusValue = { ...this.statusValue, polling: true };
    try {
      const { events, cursor } = await client.poll(this.opts.waitS ?? 25, this.cursor, this.abort?.signal);
      const ack: string[] = [];
      for (const event of events) {
        const where = this.opts.store(event);
        if (where !== 'unknown') ack.push(event.id);
      }
      if (ack.length > 0) await client.ack(ack);
      this.cursor = cursor;
      this.failures = 0;
      this.statusValue = { polling: true, lastPollAt: new Date().toISOString(), problem: null };
      if (ack.length > 0) this.opts.handle();
      return 0;
    } catch (err) {
      if (this.abort?.signal.aborted) return 0;
      this.failures += 1;
      const problem = describeInboxError(err);
      this.statusValue = { ...this.statusValue, polling: false, problem };
      if (err instanceof InboxHttpError && err.status === 503) return NOT_READY_MS;
      if (err instanceof InboxHttpError && (err.status === 401 || err.status === 403)) return BACKOFF_MS[BACKOFF_MS.length - 1]!;
      return BACKOFF_MS[Math.min(this.failures - 1, BACKOFF_MS.length - 1)]!;
    }
  }

  private async loop(): Promise<void> {
    while (this.running) {
      const wait = await this.once();
      if (!this.running) break;
      if (wait > 0) await this.pause(wait);
    }
  }
}

/** A sentence a person can act on. */
export function describeInboxError(err: unknown): string {
  if (err instanceof InboxHttpError) {
    if (err.status === 503) return 'lobstack.ai is not taking webhooks for your account yet. The app will check again in a few minutes.';
    if (err.status === 401 || err.status === 403) return 'lobstack.ai did not accept this app’s sign-in. Log In with Lobstack again in Settings.';
    if (err.status === 429) return 'lobstack.ai asked the app to slow down. It will try again shortly.';
    return `lobstack.ai answered ${err.status}: ${err.message}`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return `Could not reach lobstack.ai (${message.slice(0, 120)}). The app will keep trying.`;
}
