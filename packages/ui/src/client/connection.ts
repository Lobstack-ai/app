import type {
  ClientFrame,
  EventEnvelope,
  EventName,
  EventPayloads,
  MethodName,
  MethodParams,
  MethodResults,
  ServerFrame,
} from '@harness/core';
import {
  RequestError,
  type ConnectionStatus,
  type Transport,
  type Unsubscribe,
} from './transport.js';

const DEFAULT_URL = 'ws://127.0.0.1:8787';
const BACKOFF_MIN = 250;
const BACKOFF_MAX = 5000;
/** After this many consecutive failures we stop and say so rather than spin. */
const MAX_ATTEMPTS = 12;

/**
 * Where the daemon is.
 *
 * Query param wins so a developer can point a built UI at another daemon
 * without a rebuild; then the build-time env var; then the local default.
 */
export function resolveDaemonUrl(
  search = globalThis.location?.search ?? '',
  origin = globalThis.location?.origin ?? '',
): string {
  const params = new URLSearchParams(search);

  const base = (() => {
    const fromQuery = params.get('daemon');
    if (fromQuery) return fromQuery;
    const fromEnv = import.meta.env?.VITE_DAEMON_URL;
    if (typeof fromEnv === 'string' && fromEnv) return fromEnv;

    // Served by the daemon itself (the containerised deployment): the socket
    // is on this same origin, so derive it rather than assuming localhost.
    // A page opened from a file, a dev server, or a desktop shell keeps the
    // local default.
    if (servedByDaemon(origin)) return origin.replace(/^http/, 'ws');
    return DEFAULT_URL;
  })();

  // A remote daemon requires a token on every connection, and the only place
  // the client can get one is the URL the user opened. Carry it across.
  const token = params.get('token');
  if (!token) return base;
  const url = new URL(base);
  url.searchParams.set('token', token);
  return url.toString();
}

/**
 * Where the daemon's HTTP routes are — attachment content, chiefly.
 *
 * Derived from the socket address rather than from `location`, because those
 * two are not the same place and assuming they were is exactly the bug this
 * exists to fix. In a desktop shell the page is served from
 * `tauri://localhost`, so a relative `/attachments/<sha>` resolves against the
 * webview's own scheme interceptor: no daemon ever sees the request, and every
 * image in every thread renders broken. The socket already knew to dial
 * 127.0.0.1:8787 instead; this teaches the rest of the client the same thing.
 *
 * Returns '' when the page really is served by the daemon, so callers build a
 * same-origin relative URL and keep the cheap cached request they had.
 */
export function resolveDaemonHttpUrl(
  search = globalThis.location?.search ?? '',
  origin = globalThis.location?.origin ?? '',
): string {
  if (servedByDaemon(origin)) return '';
  const ws = resolveDaemonUrl(search, origin);
  const url = new URL(ws);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  // The token belongs on the socket, not on an <img> src, where it would land
  // in any log that records URLs. Attachment routes take it as a header.
  url.searchParams.delete('token');
  return url.toString().replace(/\/$/, '');
}

/**
 * Origins a desktop shell serves the packaged UI from.
 *
 * These are pages, not daemons. Deriving a socket address from one produces
 * `ws://tauri.localhost` -- a host that does not exist, on port 80, handled by
 * the webview's own scheme interceptor rather than the network. The socket
 * neither connects nor errors, so the client never retries and never fails: the
 * window sits on "Connecting…" until someone closes it.
 *
 * That is what this list is for. It cost an evening.
 */
const SHELL_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

/** Dev servers serve the UI; the daemon is elsewhere. */
const DEV_SERVER_PORTS = [':5173', ':4173'];

/**
 * Is this page being served by the daemon we want to talk to?
 *
 * Only then is the page's own origin the right place to open a socket. Anything
 * else -- a desktop shell, a dev server, a file:// page -- falls back to the
 * local default, which is what the fallback has always claimed to do.
 */
function servedByDaemon(origin: string): boolean {
  if (!origin.startsWith('http')) return false;
  if (SHELL_ORIGINS.has(origin)) return false;
  return !DEV_SERVER_PORTS.some((port) => origin.includes(port));
}

interface Pending {
  method: MethodName;
  resolve: (value: never) => void;
  reject: (err: Error) => void;
}

export interface ConnectionOptions {
  url?: string;
  /** Injectable for tests; defaults to the platform WebSocket. */
  socketFactory?: (url: string) => WebSocket;
  /** Injectable for tests, so backoff does not make the suite slow. */
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (handle: number) => void;
}

type AnyHandler = (data: never) => void;

/**
 * The WebSocket client.
 *
 * Two decisions worth stating. First, a request issued while the socket is down
 * is queued, not rejected: the user pressing Approve during a two-second daemon
 * restart should see their approval land, not an error toast. Second, the
 * connection owns no application state -- it re-announces `open` and the store
 * re-bootstraps, so there is exactly one path that fills the app with data.
 */
export class Connection implements Transport {
  readonly url: string;

  #socket: WebSocket | null = null;
  #status: ConnectionStatus = 'connecting';
  #seq = 0;
  #attempts = 0;
  #closed = false;
  #timer: number | null = null;

  readonly #pending = new Map<string, Pending>();
  readonly #queue: ClientFrame[] = [];
  readonly #events = new Map<string, Set<AnyHandler>>();
  readonly #statusHandlers = new Set<(s: ConnectionStatus) => void>();
  readonly #openHandlers = new Set<() => void>();

  readonly #makeSocket: (url: string) => WebSocket;
  readonly #setTimer: (fn: () => void, ms: number) => number;
  readonly #clearTimer: (handle: number) => void;

  constructor(options: ConnectionOptions = {}) {
    this.url = options.url ?? resolveDaemonUrl();
    this.#makeSocket = options.socketFactory ?? ((u) => new WebSocket(u));
    this.#setTimer =
      options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number);
    this.#clearTimer = options.clearTimer ?? ((h) => globalThis.clearTimeout(h));
    this.#open();
  }

  /* ---------------------------------------------------------------- */
  /* Public surface                                                    */
  /* ---------------------------------------------------------------- */

  status(): ConnectionStatus {
    return this.#status;
  }

  request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> {
    if (this.#closed) {
      return Promise.reject(new RequestError('closed', 'The connection has been closed.'));
    }
    // Already given up. Nothing reconnects on its own from here -- only
    // `retry()` does -- so queueing this would be queueing it forever.
    if (this.#status === 'failed') {
      return Promise.reject(
        new RequestError(
          'unreachable',
          'The daemon is not reachable, so this did not happen. Retry once it is back.',
        ),
      );
    }
    this.#seq += 1;
    const id = `c${this.#seq}`;
    const frame: ClientFrame = { t: 'req', id, method, params };
    return new Promise<MethodResults[M]>((resolve, reject) => {
      this.#pending.set(id, {
        method,
        resolve: resolve as (value: never) => void,
        reject,
      });
      this.#send(frame);
    });
  }

  on<E extends EventName>(event: E, handler: (data: EventPayloads[E]) => void): Unsubscribe {
    let set = this.#events.get(event);
    if (!set) {
      set = new Set();
      this.#events.set(event, set);
    }
    const h = handler as AnyHandler;
    set.add(h);
    return () => {
      set?.delete(h);
    };
  }

  onOpen(handler: () => void): Unsubscribe {
    this.#openHandlers.add(handler);
    return () => this.#openHandlers.delete(handler);
  }

  onStatus(handler: (status: ConnectionStatus) => void): Unsubscribe {
    this.#statusHandlers.add(handler);
    return () => this.#statusHandlers.delete(handler);
  }

  retry(): void {
    if (this.#closed) return;
    this.#attempts = 0;
    if (this.#timer !== null) {
      this.#clearTimer(this.#timer);
      this.#timer = null;
    }
    if (this.#status !== 'open') this.#open();
  }

  close(): void {
    this.#closed = true;
    if (this.#timer !== null) this.#clearTimer(this.#timer);
    this.#timer = null;
    this.#socket?.close();
    this.#socket = null;
    for (const [, p] of this.#pending) {
      p.reject(new RequestError('closed', 'The connection has been closed.'));
    }
    this.#pending.clear();
  }

  /** Requests waiting for the socket to come up. Exposed for the status line. */
  get queuedRequests(): number {
    return this.#queue.length;
  }

  /* ---------------------------------------------------------------- */
  /* Internals                                                         */
  /* ---------------------------------------------------------------- */

  #setStatus(next: ConnectionStatus): void {
    if (this.#status === next) return;
    this.#status = next;
    for (const h of this.#statusHandlers) h(next);
  }

  #open(): void {
    if (this.#closed) return;
    this.#setStatus(this.#attempts === 0 ? 'connecting' : 'reconnecting');

    let socket: WebSocket;
    try {
      socket = this.#makeSocket(this.url);
    } catch {
      this.#scheduleReconnect();
      return;
    }
    this.#socket = socket;

    socket.onopen = (): void => {
      this.#attempts = 0;
      this.#setStatus('open');
      this.#flush();
      for (const h of this.#openHandlers) h();
    };

    socket.onmessage = (ev: MessageEvent): void => {
      if (typeof ev.data !== 'string') return;
      this.#receive(ev.data);
    };

    socket.onerror = (): void => {
      // `onclose` always follows; reconnect is handled there.
    };

    socket.onclose = (): void => {
      if (this.#socket === socket) this.#socket = null;
      if (this.#closed) return;
      this.#scheduleReconnect();
    };
  }

  /**
   * Give up, and settle everything that was waiting on us.
   *
   * Queueing a request through a short restart is deliberate -- an approval
   * pressed during a two-second bounce should land -- but the promise handed
   * to the caller had no other way out. `close()` rejected the pending map and
   * nothing else did, so once the daemon was gone for good every in-flight
   * call simply never settled: `workspace.create` sat on "Creating…" with no
   * error, no timeout and no way back, for as long as the window was open.
   *
   * This is the other end of that. When the connection stops trying, every
   * caller is told, and the queue of frames that will never be sent goes with
   * it -- a request that fires minutes later, when the daemon happens to come
   * back, is not the user's intent any more.
   */
  #abandon(): void {
    this.#queue.length = 0;
    const waiting = [...this.#pending.values()];
    this.#pending.clear();
    for (const p of waiting) {
      p.reject(
        new RequestError(
          'unreachable',
          'The daemon stopped answering, so this did not happen. Retry once it is back.',
        ),
      );
    }
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#timer !== null) return;
    this.#attempts += 1;
    if (this.#attempts > MAX_ATTEMPTS) {
      this.#setStatus('failed');
      this.#abandon();
      return;
    }
    this.#setStatus('reconnecting');
    const delay = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** (this.#attempts - 1));
    this.#timer = this.#setTimer(() => {
      this.#timer = null;
      this.#open();
    }, delay);
  }

  #send(frame: ClientFrame): void {
    const socket = this.#socket;
    if (socket && socket.readyState === 1) {
      socket.send(JSON.stringify(frame));
      return;
    }
    // Down, or still handshaking. Hold it; the user's intent outlives the socket.
    this.#queue.push(frame);
  }

  #flush(): void {
    const socket = this.#socket;
    if (!socket || socket.readyState !== 1) return;
    while (this.#queue.length > 0) {
      const frame = this.#queue.shift();
      if (!frame) break;
      socket.send(JSON.stringify(frame));
    }
  }

  #receive(raw: string): void {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(raw) as ServerFrame;
    } catch {
      return;
    }
    if (frame.t === 'res') {
      const pending = this.#pending.get(frame.id);
      if (!pending) return;
      this.#pending.delete(frame.id);
      if (frame.ok) {
        pending.resolve(frame.result as never);
      } else {
        pending.reject(new RequestError(frame.error.code, frame.error.message));
      }
      return;
    }
    if (frame.t === 'evt') {
      this.#emit(frame);
    }
  }

  #emit(frame: EventEnvelope): void {
    const set = this.#events.get(frame.event);
    if (!set) return;
    for (const handler of [...set]) handler(frame.data as never);
  }
}
