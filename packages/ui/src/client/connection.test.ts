import { describe, expect, it, vi } from 'vitest';
import type { ClientFrame } from '@harness/core';
import { Connection, resolveDaemonUrl } from './connection.js';
import type { ConnectionStatus } from './transport.js';

/** A WebSocket that does nothing until the test tells it to. */
class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  drop(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  deliver(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

interface Harness {
  conn: Connection;
  timers: Array<{ fn: () => void; ms: number }>;
  statuses: ConnectionStatus[];
}

function harness(): Harness {
  FakeSocket.instances = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const statuses: ConnectionStatus[] = [];
  const conn = new Connection({
    url: 'ws://127.0.0.1:8787',
    socketFactory: (u) => new FakeSocket(u) as unknown as WebSocket,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length - 1;
    },
    clearTimer: () => undefined,
  });
  conn.onStatus((s) => statuses.push(s));
  return { conn, timers, statuses };
}

const last = (): FakeSocket => FakeSocket.instances[FakeSocket.instances.length - 1] as FakeSocket;

const sentFrames = (socket: FakeSocket): ClientFrame[] =>
  socket.sent.map((s) => JSON.parse(s) as ClientFrame);

describe('resolveDaemonUrl', () => {
  it('prefers the query parameter, then falls back to the local daemon', () => {
    expect(resolveDaemonUrl('?daemon=ws://elsewhere:9000')).toBe('ws://elsewhere:9000');
    expect(resolveDaemonUrl('')).toBe('ws://127.0.0.1:8787');
  });
});

describe('Connection', () => {
  it('resolves a request from the matching response envelope', async () => {
    const { conn } = harness();
    last().open();
    const promise = conn.request('system.auth', {});
    const frame = sentFrames(last())[0];
    expect(frame?.method).toBe('system.auth');
    last().deliver({
      t: 'res',
      id: frame?.id,
      ok: true,
      result: { authenticated: true, method: 'copilot', detail: 'ok' },
    });
    await expect(promise).resolves.toEqual({
      authenticated: true,
      method: 'copilot',
      detail: 'ok',
    });
    conn.close();
  });

  it('rejects with the daemon error code', async () => {
    const { conn } = harness();
    last().open();
    const promise = conn.request('run.get', { runId: 'run_nope' });
    const id = sentFrames(last())[0]?.id;
    last().deliver({
      t: 'res',
      id,
      ok: false,
      error: { code: 'not_found', message: 'No such run.' },
    });
    await expect(promise).rejects.toMatchObject({ code: 'not_found', message: 'No such run.' });
    conn.close();
  });

  it('queues a request issued while the socket is down and flushes it on reconnect', () => {
    const { conn, timers } = harness();
    const first = last();
    first.open();
    first.drop();

    // Never answered in this test; close() will reject it, which is expected.
    conn
      .request('approval.decide', { approvalId: 'apr_1', decision: 'approve_once' })
      .catch(() => undefined);
    expect(conn.queuedRequests).toBe(1);

    // Backoff fires; a fresh socket opens; the intent survives the outage.
    timers[0]?.fn();
    const second = last();
    expect(second).not.toBe(first);
    second.open();

    expect(conn.queuedRequests).toBe(0);
    expect(sentFrames(second)[0]?.method).toBe('approval.decide');
    conn.close();
  });

  it('backs off from 250ms, doubling to a 5s ceiling', () => {
    const { conn, timers } = harness();
    last().open();
    for (let i = 0; i < 8; i += 1) {
      last().drop();
      timers[timers.length - 1]?.fn();
    }
    expect(timers.map((t) => t.ms).slice(0, 6)).toEqual([250, 500, 1000, 2000, 4000, 5000]);
    conn.close();
  });

  it('reports its status through the observable, including reconnecting', () => {
    const { conn, statuses } = harness();
    last().open();
    last().drop();
    expect(statuses).toContain('open');
    expect(statuses).toContain('reconnecting');
    conn.close();
  });

  it('announces every open so the app can re-bootstrap', () => {
    const { conn, timers } = harness();
    const opened = vi.fn();
    conn.onOpen(opened);
    last().open();
    last().drop();
    timers[0]?.fn();
    last().open();
    expect(opened).toHaveBeenCalledTimes(2);
    conn.close();
  });

  it('dispatches events to the handler for that event only', () => {
    const { conn } = harness();
    last().open();
    const onDelta = vi.fn();
    const onNotice = vi.fn();
    conn.on('message.delta', onDelta);
    conn.on('notice', onNotice);

    last().deliver({
      t: 'evt',
      event: 'message.delta',
      data: { messageId: 'msg_1', threadId: 'th_1', text: 'hi' },
    });

    expect(onDelta).toHaveBeenCalledWith({ messageId: 'msg_1', threadId: 'th_1', text: 'hi' });
    expect(onNotice).not.toHaveBeenCalled();
    conn.close();
  });

  it('shrugs off a malformed frame', () => {
    const { conn } = harness();
    last().open();
    expect(() => last().onmessage?.({ data: 'not json' })).not.toThrow();
    conn.close();
  });

  it('gives up after enough failures and says so', () => {
    const { conn, timers } = harness();
    // Twelve retries are scheduled and taken; the thirteenth failure stops it.
    for (let i = 0; i < 12; i += 1) {
      last().drop();
      timers[timers.length - 1]?.fn();
    }
    last().drop();
    expect(conn.status()).toBe('failed');

    // retry() abandons the backoff and starts again from scratch.
    conn.retry();
    expect(conn.status()).toBe('connecting');
    conn.close();
  });
});

describe('resolveDaemonUrl inside a desktop shell', () => {
  /*
   * The regression that produced a window stuck on "Connecting…" with no error
   * and no way to tell why.
   *
   * The shell serves the packaged UI from its own origin. Deriving a socket
   * address from that origin yields `ws://tauri.localhost`: a host that does
   * not resolve, on port 80, intercepted by the webview's scheme handler rather
   * than reaching the network. The socket never opens and never errors, so the
   * client's retry and give-up logic -- both of which work -- are never
   * reached. Nothing in the app is in a position to notice.
   */
  for (const origin of ['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost']) {
    it(`does not dial the shell's own origin (${origin})`, () => {
      expect(resolveDaemonUrl('', origin)).toBe('ws://127.0.0.1:8787');
    });
  }

  it('still derives the socket from a daemon that served the page', () => {
    expect(resolveDaemonUrl('', 'http://192.168.1.40:8787')).toBe('ws://192.168.1.40:8787');
  });

  it('still ignores the dev servers', () => {
    expect(resolveDaemonUrl('', 'http://localhost:5173')).toBe('ws://127.0.0.1:8787');
    expect(resolveDaemonUrl('', 'http://localhost:4173')).toBe('ws://127.0.0.1:8787');
  });
});
