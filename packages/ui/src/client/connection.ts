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
  isResting,
  RequestError,
  type ConnectionStatus,
  type Rest,
  type Transport,
  type Unsubscribe,
} from './transport.js';

const DEFAULT_URL = 'ws://127.0.0.1:8787';
const BACKOFF_MIN = 250;
const BACKOFF_MAX = 5000;
/** After this many consecutive failures we stop and say so rather than spin. */
const MAX_ATTEMPTS = 12;

/** The front door's own close codes (lobstack-cloud door.ts). */
const REST_CODES: Record<number, Rest> = { 4408: 'asleep', 4402: 'capped', 4401: 'signed_out' };

/**
 * Why a line would not open, asked of the page's own address: a browser never
 * says what status refused a WebSocket. Only the front door answers this way.
 * Null for every other server, and when nothing answers.
 */
export async function askDoor(wsUrl: string, http: typeof fetch = fetch): Promise<Rest | null> {
  if (!wsUrl.startsWith('wss:') || isLoopbackDaemon(wsUrl)) return null;
  const at = new URL('/healthz', wsUrl.replace(/^ws/, 'http'));
  if (globalThis.location?.origin !== at.origin) return null;
  try {
    const res = await http(at, { cache: 'no-store', credentials: 'same-origin' });
    if (res.status === 409 && res.headers.get('x-lobstack-asleep')) return 'asleep';
    if (res.headers.get('x-lobstack-door') === null) return null;
    return res.status === 402 ? 'capped' : res.status === 401 ? 'signed_out' : null;
  } catch {
    return null;
  }
}

/**
 * Where the daemon is.
 *
 * Query param wins so a developer can point a built UI at another daemon
 * without a rebuild; then the build-time env var; then the local default.
 *
 * The token is NOT carried into this URL any more: see `resolveDaemonToken`
 * and `SOCKET_PROTOCOL`.
 */
export function resolveDaemonUrl(
  search = globalThis.location?.search ?? '',
  origin = globalThis.location?.origin ?? '',
): string {
  const params = new URLSearchParams(search);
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
}

/**
 * The token for the socket, when the page was opened with one.
 *
 * Every connection needs one. The desktop shell hands it over through
 * `daemon_info`; a browser tab gets it from the URL the daemon printed
 * (`http://host:8787/?token=…`), which is the only thing a person can paste.
 */
export function resolveDaemonToken(search = globalThis.location?.search ?? ''): string | null {
  const token = new URLSearchParams(search).get('token')?.trim();
  return token ? token : null;
}

/**
 * The subprotocol the daemon speaks, and where the token rides.
 *
 * `new WebSocket(url, protocols)` can set exactly one header,
 * `Sec-WebSocket-Protocol`, and that is where the token goes: offered as
 * `auth.<token>` beside `lobstack.v1`, and never echoed back by the daemon.
 * A query string would put it in proxy logs and history instead.
 * Mirrors `PROTOCOL` / `AUTH_PREFIX` in packages/server/src/wsServer.ts.
 */
export const SOCKET_PROTOCOL = 'lobstack.v1';
const AUTH_PREFIX = 'auth.';

/** RFC 7230 `token` characters: what a subprotocol name may contain. */
const HEADER_SAFE = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;

/**
 * How to open a socket with this token: the protocols to offer, and the URL.
 *
 * `legacy` adds `?token=` as well, for a remote daemon from before the
 * subprotocol (it cannot read the header). A token that cannot be a header
 * value -- a hand-set `HARNESS_TOKEN` with a space in it -- only has the URL.
 */
export function socketAuth(
  url: string,
  token: string | null | undefined,
  legacy = false,
): { url: string; protocols: string[] } {
  if (!token) return { url, protocols: [SOCKET_PROTOCOL] };
  const headerSafe = HEADER_SAFE.test(token);
  const protocols = headerSafe ? [SOCKET_PROTOCOL, `${AUTH_PREFIX}${token}`] : [SOCKET_PROTOCOL];
  if (!legacy && headerSafe) return { url, protocols };
  const u = new URL(url);
  u.searchParams.set('token', token);
  return { url: u.toString(), protocols };
}

/** True for a daemon on this machine, which is always the same build as the window. */
export function isLoopbackDaemon(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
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
  // The token belongs on the socket, never on an <img> src, where it would
  // land in any log that records URLs. A `?daemon=` URL could still carry one.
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
  /**
   * The daemon's token. Defaults to `?token=` on the page's own URL. Sent in
   * `Sec-WebSocket-Protocol`; see `socketAuth`.
   */
  token?: string | null;
  /** Injectable for tests; defaults to the platform WebSocket. */
  socketFactory?: (url: string, protocols: string[]) => WebSocket;
  /** Injectable for tests, so backoff does not make the suite slow. */
  setTimer?: (fn: () => void, ms: number) => number;
  /**
   * Whether a server answers at this address at all (any HTTP response). Test
   * seam. Decides whether a socket that never opened was refused or just
   * unreachable: only a server that is up and said no justifies putting the
   * token in the URL.
   */
  reachable?: (wsUrl: string) => Promise<boolean>;
  clearTimer?: (handle: number) => void;
  /** Test seam for `askDoor`. */
  askDoor?: (wsUrl: string) => Promise<Rest | null>;
}

type AnyHandler = (data: never) => void;

const RESTING: Record<Rest, string> = {
  asleep: 'This computer is asleep, so this did not happen. Wake it first.',
  capped: 'This computer is paused at its spending cap, so this did not happen.',
  signed_out: 'You’re signed out of this computer, so this did not happen.',
};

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
  readonly #token: string | null;
  /**
   * Also put the token in the URL. Turned on, for good, after a handshake to
   * a remote daemon fails without ever opening: an image older than the
   * subprotocol only reads `?token=`. Never for loopback, whose daemon is
   * always the one this build shipped with.
   */
  #legacyAuth = false;
  #everOpened = false;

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

  readonly #makeSocket: (url: string, protocols: string[]) => WebSocket;
  readonly #setTimer: (fn: () => void, ms: number) => number;
  readonly #reachable: (wsUrl: string) => Promise<boolean>;
  readonly #clearTimer: (handle: number) => void;
  readonly #askDoor: (wsUrl: string) => Promise<Rest | null>;

  constructor(options: ConnectionOptions = {}) {
    this.url = options.url ?? resolveDaemonUrl();
    this.#token = options.token === undefined ? resolveDaemonToken() : options.token;
    this.#makeSocket = options.socketFactory ?? ((u, p) => new WebSocket(u, p));
    this.#reachable =
      options.reachable ??
      ((u) =>
        fetch(u.replace(/^ws/, 'http'), { mode: 'no-cors', cache: 'no-store' }).then(
          () => true,
          () => false,
        ));
    this.#askDoor = options.askDoor ?? ((u) => askDoor(u));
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
    if (isResting(this.#status)) {
      return Promise.reject(new RequestError('unreachable', RESTING[this.#status]));
    }
    if (this.#status === 'failed') {
      return Promise.reject(
        new RequestError(
          'unreachable',
          'The Lobstack background service is not reachable, so this did not happen. Retry once it is back.',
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

  /** Nobody is using this tab: let the cloud computer sleep (idle.ts). */
  rest(): void {
    if (this.#status === 'open') this.#rest('asleep');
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
    let opened = false;
    try {
      const auth = socketAuth(this.url, this.#token, this.#legacyAuth);
      socket = this.#makeSocket(auth.url, auth.protocols);
    } catch {
      this.#scheduleReconnect();
      return;
    }
    this.#socket = socket;

    socket.onopen = (): void => {
      opened = true;
      this.#everOpened = true;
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

    socket.onclose = (ev?: CloseEvent): void => {
      if (this.#socket === socket) this.#socket = null;
      if (this.#closed) return;
      const rest = REST_CODES[ev?.code ?? 0];
      if (rest) return this.#rest(rest);
      // A line that broke while the front door was letting go (a laptop's lid
      // closed) never heard the code: the next tries are refused, with no reason.
      if (!opened) {
        void this.#askDoor(this.url).then((why) => {
          if (why && !this.#closed && this.#status !== 'open') this.#rest(why);
        });
      }
      // An older remote image reads only `?token=`. But a server that was merely
      // down or restarting also closes without opening, and the URL form would
      // then stay on for good, with the token in proxy logs. So fall back only
      // when the server answers at all.
      if (!opened && !this.#everOpened && this.#token && !this.#legacyAuth && !isLoopbackDaemon(this.url)) {
        void this.#reachable(this.url).then((up) => {
          if (up) this.#legacyAuth = true;
        });
      }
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
  #abandon(message = 'The Lobstack background service stopped answering, so this did not happen. Retry once it is back.'): void {
    this.#queue.length = 0;
    const waiting = [...this.#pending.values()];
    this.#pending.clear();
    for (const p of waiting) {
      p.reject(new RequestError('unreachable', message));
    }
  }

  /** Let go for a reason. Nothing is tried again until a person asks. */
  #rest(why: Rest): void {
    if (this.#timer !== null) this.#clearTimer(this.#timer);
    this.#timer = null;
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.#setStatus(why);
    this.#abandon(RESTING[why]);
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
