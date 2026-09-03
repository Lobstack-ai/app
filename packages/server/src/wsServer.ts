import { WebSocketServer, type WebSocket } from 'ws';
import {
  ErrorCodes,
  ProtocolError,
  type ClientFrame,
  type EventName,
  type ServerFrame,
} from '@harness/core';
import type { EventBus } from './bus.js';
import { dispatch, type RpcDeps } from './rpc.js';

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
  bus: EventBus;
}

export interface RunningServer {
  close(): Promise<void>;
  readonly clients: number;
  readonly port: number;
}

export function startWsServer(opts: WsServerOptions): Promise<RunningServer> {
  const wss = new WebSocketServer({ host: opts.host, port: opts.port });
  const sockets = new Set<WebSocket>();

  const send = (socket: WebSocket, frame: ServerFrame): void => {
    if (socket.readyState !== socket.OPEN) return;
    try {
      socket.send(JSON.stringify(frame));
    } catch (err) {
      console.error('[ws] send failed', err);
    }
  };

  // Every server event goes to every connected client. There is one workspace
  // and one user; per-socket filtering is a Phase 3 problem, not this one.
  const unsubscribe = opts.bus.onAny((event, data) => {
    const frame: ServerFrame = { t: 'evt', event: event as EventName, data } as ServerFrame;
    for (const socket of sockets) send(socket, frame);
  });

  wss.on('connection', (socket) => {
    sockets.add(socket);

    socket.on('message', (raw) => {
      void (async () => {
        let frame: ClientFrame;
        try {
          frame = JSON.parse(String(raw)) as ClientFrame;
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

        try {
          const result = await dispatch(frame.method, frame.params, opts.deps);
          send(socket, { t: 'res', id: frame.id, ok: true, result });
        } catch (err) {
          const isProtocol = err instanceof ProtocolError;
          if (!isProtocol) console.error(`[ws] ${frame.method} failed`, err);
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

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => {
      const address = wss.address();
      const port = typeof address === 'object' && address ? address.port : opts.port;
      resolve({
        get clients() {
          return sockets.size;
        },
        port,
        close: () =>
          new Promise<void>((done) => {
            unsubscribe();
            for (const socket of sockets) socket.close();
            sockets.clear();
            wss.close(() => done());
          }),
      });
    });
  });
}
