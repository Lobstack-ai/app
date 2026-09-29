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
  /** Extra browser origins allowed to connect, beyond the built-in dev ones. */
  allowedOrigins?: string[];
  /**
   * Share a port with the HTTP server instead of binding one.
   *
   * This is what makes the containerised deployment one URL: the client is
   * served from the same origin it then opens a socket back to.
   */
  httpServer?: HttpServer;
  /**
   * Require the token even from an allowed browser origin.
   *
   * On loopback, an origin check is enough: the only pages that can reach the
   * socket are ones already running on this machine. Once the daemon is
   * listening on a network interface, "a browser at the right origin" is
   * anybody on the internet, so the token becomes mandatory.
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
type IdentifiedRequest = IncomingMessage & { [CALLER]?: Caller };

/**
 * Origins a browser may connect from.
 *
 * This matters more than it looks. WebSocket connections are NOT subject to
 * CORS: any page the user visits can open a socket to localhost and, without
 * this check, drive the daemon -- reading the workspace, and (via a custom
 * stdio MCP connector, which is a command line) running arbitrary code as the
 * user. A drive-by from any website.
 *
 * Browsers always send `Origin` on a WebSocket handshake and it cannot be
 * forged by page script, so an allowlist is a real defence. A missing Origin
 * means a non-browser client -- the desktop shell, a test, curl -- which is a
 * process already running as the user and is allowed through; the token is
 * what guards that case.
 */
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  // Tauri serves the packaged UI from these.
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

export interface RunningServer {
  close(): Promise<void>;
  readonly clients: number;
  readonly port: number;
}

/** 30MB: four 5MB images, base64's third on top, and room for the message. */
const MAX_FRAME_BYTES = 30 * 1024 * 1024;

export function startWsServer(opts: WsServerOptions): Promise<RunningServer> {
  const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...(opts.allowedOrigins ?? [])]);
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
    verifyClient: ({ origin, req }, done) => {
      // Two ways in, and a caller needs one of them.
      //
      //  - A browser sends Origin, which page script cannot forge. An origin
      //    we know is sufficient, and is how the dev UI connects without
      //    having any way to read a file.
      //  - A non-browser caller sends no Origin. It must present the token,
      //    which lives in the data directory as an owner-only file, so the
      //    desktop shell can read it and another user on the box cannot.
      //
      // A page on evil.example.com has the wrong origin and no token, so it
      // gets neither.
      const originAllowed = Boolean(origin) && allowedOrigins.has(origin);

      const url = new URL(req.url ?? '/', 'http://localhost');
      const raw =
        url.searchParams.get('token') ??
        req.headers['x-harness-token'] ??
        bearer(req.headers.authorization);
      const presented = typeof raw === 'string' ? raw : '';

      /*
       * A wrong token counts against the place it came from, and a place with
       * too many is told to wait -- before its token is even looked at. See
       * authLimiter.ts. No token at all is not a guess and is not counted.
       */
      let caller: Caller | null = null;
      if (presented) {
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
      const tokenAllowed = caller !== null;
      // Who this connection is, for every call it makes. A browser let in by
      // origin alone, on loopback, is the owner -- exactly as before people.
      (req as IdentifiedRequest)[CALLER] = caller ?? owner;

      // On a network interface the token is required outright; the origin
      // check only narrows which browsers may present it.
      if (opts.requireToken) {
        if (tokenAllowed && (!origin || originAllowed)) {
          done(true);
          return;
        }
        log().warn('ws', 'refused: this daemon requires a token on every connection');
        done(false, 401, 'Unauthorized');
        return;
      }

      if (originAllowed || tokenAllowed) {
        done(true);
        return;
      }

      if (origin) {
        log().warn('ws', 'refused a connection', { origin });
        done(false, 403, 'Forbidden origin');
      } else {
        log().warn('ws', 'refused a connection with no origin and no valid token');
        done(false, 401, 'Unauthorized');
      }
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

  // Every event from the ACTIVE workspace goes to every connected client.
  // There is one user, so per-socket filtering is still a Phase 3 problem --
  // but per-WORKSPACE filtering is not optional, and it happens upstream of
  // here: `opts.bus` is subscribed to one workspace at a time.
  const unsubscribe = opts.bus.onAny((event, data) => {
    const frame: ServerFrame = { t: 'evt', event: event as EventName, data } as ServerFrame;
    for (const socket of sockets) send(socket, frame);
  });

  wss.on('connection', (socket, req: IdentifiedRequest) => {
    sockets.add(socket);
    const caller = req[CALLER] ?? owner;
    callers.set(socket, caller);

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
        for (const socket of sockets) socket.close();
        sockets.clear();
        wss.close(() => done());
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

/** `Authorization: Bearer <token>` -> `<token>`. */
function bearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}
