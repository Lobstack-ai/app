import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ErrorCodes,
  ProtocolError,
  type Caller,
  type ClientFrame,
  type EventName,
  type ServerFrame,
} from '@harness/core';
import type { EventBus } from './bus.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { LOCKED_ALLOWS } from './lock.js';
import { log } from './logger.js';
import { AuthLimiter, remoteKey } from './authLimiter.js';
import { sameToken, type PeopleStore } from './people.js';

/**
 * The socket.
 *
 * Deliberately thin: framing, dispatch, and fan-out. All behaviour is in the
 * orchestrator and the handlers, so the transport can be swapped (a Unix socket
 * for the desktop shell, TLS for the Phase 3 cloud runner) without touching
 * anything else.
 */

export interface WsServerOptions {
  host: string;
  port: number;
  deps: RpcDeps;
  /**
   * What to forward to connected clients.
   *
   * Typed as "anything with `onAny`" rather than as an `EventBus`, because the
   * daemon passes the workspace manager here: there is one bus per workspace,
   * and the manager's `onAny` follows whichever one is active. A test passes a
   * bare bus and gets the old behaviour.
   */
  bus: Pick<EventBus, 'onAny'>;
  /**
   * Shared secret the client must present. When set, a connection without it
   * is refused before any frame is dispatched.
   */
  token?: string;
  /** Extra browser origins allowed to connect, beyond the shell's own. */
  allowedOrigins?: string[];
  /**
   * Development mode: `pnpm dev`, `pnpm daemon`, a debug build of the shell.
   *
   * Adds the Vite origins (5173, 4173) to the allowlist and, on loopback
   * only, lets a browser at an allowed origin in without the token -- the
   * behaviour every build had before 2026-10-17, kept because the Vite UI has
   * no way to learn a token. Never set by a packaged build. See `verifyClient`.
   */
  dev?: boolean;
  /**
   * Share a port with the HTTP server instead of binding one.
   *
   * This is what makes the containerised deployment one URL: the client is
   * served from the same origin it then opens a socket back to.
   */
  httpServer?: HttpServer;
  /**
   * The daemon is listening on a network interface.
   *
   * The token is required on every connection either way (outside `dev`).
   * What this changes is that even `dev` cannot relax it: off loopback, "a
   * browser at the right origin" is anybody on the internet.
   */
  requireToken?: boolean;
  /**
   * People with their own tokens, on a server several people use. Absent means
   * the owner's token is the only one, which is how every install began.
   */
  people?: PeopleStore;
  /** What the owner is called in the trail. Defaults to the people store's, or "Owner". */
  ownerName?: string;
  /** Slows down wrong tokens. One is made per server when not passed. */
  limiter?: AuthLimiter;
  /** Read the client address from `X-Forwarded-For`. See `remoteKey`. */
  trustProxy?: boolean;
}

/** Where `verifyClient` leaves who a connection is, for the `connection` handler. */
const CALLER = Symbol('harness.caller');
/** The owner’s terminal, programs being debugged, mail, calendars, lock screen, models and plans. */
const OWNERS_EVENT = /^(terminal|mail|calendar|lock|models|plan)\.|^code\.debug$/;
type IdentifiedRequest = IncomingMessage & { [CALLER]?: Caller };

/**
 * Origins a browser may connect from.
 *
 * WebSocket connections are NOT subject to CORS: any page the user visits can
 * open a socket to localhost and, without a check, drive the daemon --
 * reading the workspace and (via a custom stdio MCP connector, which is a
 * command line) running arbitrary code as the user.
 *
 * Until 2026-10-17 an allowed Origin was ENOUGH on loopback. It is not: a
 * browser cannot forge `Origin`, but every other program can, so any process
 * on the machine -- or another user on it -- could connect by sending
 * `Origin: tauri://localhost` and be the owner. Now the token is what admits a
 * connection, and the origin is a second gate that narrows which browsers may
 * present one.
 */
const SHELL_ORIGINS = [
  // Tauri serves the packaged UI from these.
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

/** Vite's dev server and preview. Allowed only in development mode. */
export const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

/**
 * The WebSocket subprotocol this daemon speaks, and the prefix a client puts
 * its token behind.
 *
 * A browser's `new WebSocket(url, protocols)` can set exactly one header,
 * `Sec-WebSocket-Protocol`, and that is where the token goes: a query string
 * lands in proxy logs, browser history and the `Referer` of nothing in
 * particular, a header lands nowhere. The client offers
 * `[PROTOCOL, AUTH_PREFIX + token]`; the server answers with PROTOCOL only,
 * because whatever it echoes is visible to page script and any proxy.
 */
export const PROTOCOL = 'lobstack.v1';
export const AUTH_PREFIX = 'auth.';
export interface RunningServer {
  close(): Promise<void>;
  readonly clients: number;
  readonly port: number;
}

/** 30MB: four 5MB images, base64's third on top, and room for the message. */
const MAX_FRAME_BYTES = 30 * 1024 * 1024;

export function startWsServer(opts: WsServerOptions): Promise<RunningServer> {
  const allowedOrigins = new Set([...SHELL_ORIGINS, ...(opts.dev ? DEV_ORIGINS : []), ...(opts.allowedOrigins ?? [])]);
  const limiter = opts.limiter ?? new AuthLimiter();
  const owner: Caller = {
    name: opts.ownerName ?? opts.people?.ownerName ?? 'Owner',
    role: 'admin',
    kind: 'owner',
  };

  /**
   * Whose token this is: the owner's, a person's, or nobody's.
   *
   * The owner's is checked first and on its own, so a people file somebody
   * broke by hand can never lock the owner out of their own server.
   */
  const identify = (presented: string): Caller | null => {
    if (opts.token && sameToken(presented, opts.token)) return owner;
    if (!opts.people) return null;
    try {
      return opts.people.verify(presented);
    } catch (err) {
      log().error('ws', 'the people file could not be read; only the owner token works until it is fixed', { err });
      return null;
    }
  };

  const wss = new WebSocketServer({
    ...(opts.httpServer
      ? { server: opts.httpServer }
      : { host: opts.host, port: opts.port }),
    /*
     * A frame bigger than this is refused by the transport.
     *
     * `ws` defaults to 100MB, and every frame is `JSON.parse`d into memory
     * before any handler sees it — so without this, one client sending a 100MB
     * string is 100MB of daemon heap before a single size rule has run.
     *
     * Sized from the rules it backstops: four attachments at the 5MB image cap
     * is 20MB, base64 adds a third, and the rest is the message around it. The
     * per-attachment and per-message caps in `attachments.ts` are the real
     * limits and give a person a sentence they can act on; this one exists so
     * that a client ignoring them cannot exhaust the process first.
     */
    maxPayload: MAX_FRAME_BYTES,
    /*
     * Answer with our protocol name and nothing else.
     *
     * `ws` echoes the FIRST protocol offered when this is left unset, and a
     * client that offered `auth.<token>` first would get its token written
     * back into a response header. Returning false for a client that offered
     * only other names omits the header, which is what a client that offered
     * nothing expects too.
     */
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
    verifyClient: ({ origin, req }, done) => {
      // A browser sends Origin, which page script cannot forge; anything else
      // can send whatever it likes, or nothing. So the origin can only ever
      // REFUSE: an origin we do not know is turned away even with the right
      // token, and an origin we do know proves nothing on its own.
      const originAllowed = Boolean(origin) && allowedOrigins.has(origin);

      /*
       * An origin we do not know is refused before anything is counted. Any
       * page the person visits can open a socket to loopback with junk tokens,
       * and if those counted, a drive-by could lock the app out of its own
       * daemon. Off loopback the answer stays 401, as it always was.
       */
      if (origin && !originAllowed) {
        log().warn('ws', 'refused a connection', { origin });
        if (opts.requireToken) done(false, 401, 'Unauthorized');
        else done(false, 403, 'Forbidden origin');
        return;
      }

      const presented = presentedToken(req);

      /*
       * Off loopback, a wrong token counts against the place it came from, and
       * a place with too many is told to wait -- before its token is even
       * looked at. See authLimiter.ts. No token at all is not a guess and is
       * not counted. On loopback there is nothing to guess (256 bits) and every
       * local program shares one address, so counting would only let any of
       * them lock the owner out.
       */
      let caller: Caller | null = null;
      if (presented && !opts.requireToken) {
        caller = identify(presented);
      } else if (presented) {
        const key = remoteKey(req, opts.trustProxy ?? false);
        const verdict = limiter.check(key);
        if (!verdict.allowed) {
          log().warn('ws', 'refused: too many wrong tokens from this address', { retryAfterMs: verdict.retryAfterMs });
          done(false, 429, 'Too many failed sign-ins. Try again later.', {
            'Retry-After': String(Math.ceil(verdict.retryAfterMs / 1000)),
          });
          return;
        }
        caller = identify(presented);
        if (caller) limiter.succeed(key);
        else limiter.fail(key);
      }

      // Off loopback the token is required outright, and only an allowed
      // browser (or no browser at all) may present it.
      if (opts.requireToken) {
        if (caller && (!origin || originAllowed)) {
          (req as IdentifiedRequest)[CALLER] = caller;
          done(true);
          return;
        }
        log().warn('ws', 'refused: this daemon requires a token on every connection');
        done(false, 401, 'Unauthorized');
        return;
      }

      if (caller) {
        (req as IdentifiedRequest)[CALLER] = caller;
        done(true);
        return;
      }

      /*
       * Development only, loopback only: a browser at an allowed origin is the
       * owner with no token, as every build behaved before 2026-10-17. The Vite
       * UI on 5173 has no way to read a token, and `pnpm dev` is a developer's
       * own machine. A packaged build never passes `dev`.
       */
      if (opts.dev && originAllowed) {
        (req as IdentifiedRequest)[CALLER] = owner;
        done(true);
        return;
      }

      log().warn('ws', 'refused a connection with no valid token', origin ? { origin } : undefined);
      done(false, 401, 'Unauthorized');
    },
  });
  const sockets = new Set<WebSocket>();
  /** Who each open socket is, so a revoked person's windows can be closed. */
  const callers = new WeakMap<WebSocket, Caller>();

  /*
   * `token revoke` may run in another process (the command line), so the
   * daemon cannot be told; it looks. Every few seconds, any open connection
   * belonging to somebody no longer on the list is closed. The per-call check
   * below catches a revoked person the moment they try anything; this catches
   * the window that is only listening.
   */
  const sweep = opts.people
    ? setInterval(() => {
        for (const socket of sockets) {
          const c = callers.get(socket);
          if (c?.kind !== 'person') continue;
          let still = true;
          try {
            still = opts.people!.has(c.name);
          } catch {
            // An unreadable people file is logged where tokens are checked.
          }
          if (!still) socket.close(4401, 'Access removed');
        }
      }, 5_000)
    : null;
  sweep?.unref();

  const send = (socket: WebSocket, frame: ServerFrame): void => {
    if (socket.readyState !== socket.OPEN) return;
    try {
      socket.send(JSON.stringify(frame));
    } catch (err) {
      log().error('ws', 'send failed', { err });
    }
  };

  /** The owner's own windows: a page has an Origin, the command line has none. */
  const windows = new WeakSet<WebSocket>();
  const behindLock = (socket: WebSocket): boolean => opts.deps.lock?.locked === true && windows.has(socket);

  // Every event from the ACTIVE workspace goes to every connected client,
  // except what is the owner's own: the methods behind these are owner only,
  // so somebody with a named token must not be told what they say either.
  // Per-WORKSPACE filtering happens upstream of here: `opts.bus` is subscribed
  // to one workspace at a time.
  const unsubscribe = opts.bus.onAny((event, data) => {
    const frame: ServerFrame = { t: 'evt', event: event as EventName, data } as ServerFrame;
    const own = OWNERS_EVENT.test(event);
    for (const socket of sockets) {
      if (own && callers.get(socket)?.kind !== 'owner') continue;
      if (event === 'lock.changed' || !behindLock(socket)) send(socket, frame);
    }
  });

  wss.on('connection', (socket, req: IdentifiedRequest) => {
    // Set by `verifyClient` on every path that admits a connection. A socket
    // without one got here some other way and is not anybody.
    const caller = req[CALLER];
    if (!caller) {
      socket.close(4401, 'Unauthorized');
      return;
    }
    sockets.add(socket);
    callers.set(socket, caller);
    if (caller.kind === 'owner' && req.headers.origin) windows.add(socket);

    socket.on('message', (raw) => {
      void (async () => {
        let frame: ClientFrame;
        try {
          const parsed: unknown = JSON.parse(String(raw));
          // `JSON.parse('null')` is valid and yields null, which would throw on
          // the shape check below and leave the client's promise unsettled.
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('not an object');
          }
          frame = parsed as ClientFrame;
        } catch {
          send(socket, {
            t: 'res',
            id: 'unknown',
            ok: false,
            error: { code: ErrorCodes.BAD_REQUEST, message: 'Malformed frame.' },
          });
          return;
        }

        if (frame.t !== 'req' || typeof frame.id !== 'string') {
          send(socket, {
            t: 'res',
            id: typeof frame?.id === 'string' ? frame.id : 'unknown',
            ok: false,
            error: { code: ErrorCodes.BAD_REQUEST, message: 'Expected a request frame.' },
          });
          return;
        }

        /*
         * A person whose token was revoked keeps no open door. Checked on every
         * call rather than only at connect, so `token revoke` takes effect on a
         * window that is already open -- not at its next reconnect.
         */
        if (caller.kind === 'person' && opts.people && !opts.people.has(caller.name)) {
          send(socket, {
            t: 'res',
            id: frame.id,
            ok: false,
            error: { code: ErrorCodes.NOT_AUTHENTICATED, message: 'Your access to this server was removed.' },
          });
          socket.close(4401, 'Access removed');
          return;
        }

        /*
         * Locked: a window at this computer is told only what the lock screen
         * needs. The phone and other people come in their own ways and are
         * not at this keyboard.
         */
        if (behindLock(socket) && !LOCKED_ALLOWS.has(frame.method)) {
          send(socket, { t: 'res', id: frame.id, ok: false, error: { code: ErrorCodes.LOCKED, message: 'LobstackOS is locked.' } });
          return;
        }

        try {
          const result = await dispatch(frame.method, frame.params, opts.deps, caller);
          send(socket, { t: 'res', id: frame.id, ok: true, result });
        } catch (err) {
          const isProtocol = err instanceof ProtocolError;
          if (!isProtocol) log().error('ws', 'call failed', { method: frame.method, err });
          send(socket, {
            t: 'res',
            id: frame.id,
            ok: false,
            error: {
              code: isProtocol ? err.code : ErrorCodes.INTERNAL,
              message:
                isProtocol
                  ? err.message
                  : err instanceof Error
                    ? err.message
                    : 'Something went wrong.',
            },
          });
        }
      })();
    });

    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  });

  const finish = (port: number): RunningServer => ({
    get clients() {
      return sockets.size;
    },
    port,
    close: () =>
      new Promise<void>((done) => {
        unsubscribe();
        if (sweep) clearInterval(sweep);
        const open = [...sockets];
        for (const socket of open) socket.close();
        sockets.clear();
        /* A window that is gone without a goodbye would otherwise be waited for, 30 seconds of it. */
        const cut = setTimeout(() => open.forEach((socket) => socket.terminate()), 300);
        wss.close(() => {
          clearTimeout(cut);
          done();
        });
      }),
  });

  // When sharing an HTTP server, that server owns the listen call.
  if (opts.httpServer) {
    return Promise.resolve(finish(opts.port));
  }

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => {
      const address = wss.address();
      resolve(finish(typeof address === 'object' && address ? address.port : opts.port));
    });
  });
}

/**
 * The token a connection presented, wherever it put it.
 *
 * In order: the subprotocol (what the app sends), the query string (a link
 * the server printed, and every client from before the subprotocol), the
 * `X-Harness-Token` header and `Authorization: Bearer` (scripts and tests).
 */
function presentedToken(req: IncomingMessage): string {
  const offered = req.headers['sec-websocket-protocol'];
  if (typeof offered === 'string') {
    for (const p of offered.split(',')) {
      const name = p.trim();
      if (name.startsWith(AUTH_PREFIX) && name.length > AUTH_PREFIX.length) return name.slice(AUTH_PREFIX.length);
    }
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const raw = url.searchParams.get('token') ?? req.headers['x-harness-token'] ?? bearer(req.headers.authorization);
  return typeof raw === 'string' ? raw : '';
}

/** `Authorization: Bearer <token>` -> `<token>`. */
function bearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}
