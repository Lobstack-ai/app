import { describe, expect, it, vi } from 'vitest';
import type { ClientFrame } from '@harness/core';
import { askDoor, Connection, resolveDaemonToken, resolveDaemonUrl, resolveDaemonHttpUrl, socketAuth } from './connection.js';
import type { ConnectionStatus, Rest } from './transport.js';

/** A WebSocket that does nothing until the test tells it to. */
class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((ev?: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols: string[] = [],
  ) {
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

  drop(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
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

function harness(opts: { url?: string; token?: string | null; reachable?: boolean } = {}): Harness {
  FakeSocket.instances = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const statuses: ConnectionStatus[] = [];
  const conn = new Connection({
    url: opts.url ?? 'ws://127.0.0.1:8787',
    token: opts.token ?? null,
    socketFactory: (u, p) => new FakeSocket(u, p) as unknown as WebSocket,
    reachable: () => Promise.resolve(opts.reachable ?? true),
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

describe('the token', () => {
  it('rides in the subprotocol header, not the URL', () => {
    const h = harness({ token: 'tok_123-abc' });
    expect(last().url).toBe('ws://127.0.0.1:8787');
    expect(last().protocols).toEqual(['lobstack.v1', 'auth.tok_123-abc']);
    h.conn.close();
  });

  it('is read from the page URL a daemon printed, and never copied into the socket URL', () => {
    expect(resolveDaemonToken('?token=abc')).toBe('abc');
    expect(resolveDaemonToken('')).toBeNull();
    expect(resolveDaemonUrl('?token=abc', 'http://192.168.1.40:8787')).toBe('ws://192.168.1.40:8787');
    expect(socketAuth('ws://h:1', 'abc')).toEqual({ url: 'ws://h:1', protocols: ['lobstack.v1', 'auth.abc'] });
  });

  /* A remote image older than the subprotocol reads only `?token=`. */
  it('adds the URL form for a remote daemon that answered, then refused the header before ever opening', async () => {
    const h = harness({ url: 'wss://bots.example.com', token: 'tok' });
    last().drop();
    await Promise.resolve();
    h.timers.at(-1)?.fn();
    expect(last().url).toBe('wss://bots.example.com/?token=tok');
    h.conn.close();
  });

  it('keeps the token out of the URL when the remote server was merely unreachable', async () => {
    const h = harness({ url: 'wss://bots.example.com', token: 'tok', reachable: false });
    last().drop();
    await Promise.resolve();
    h.timers.at(-1)?.fn();
    expect(last().url).toBe('wss://bots.example.com');
    h.conn.close();
  });

  it('never for this machine, whose daemon is always the same build', () => {
    const h = harness({ token: 'tok' });
    last().drop();
    h.timers.at(-1)?.fn();
    expect(last().url).toBe('ws://127.0.0.1:8787');
    h.conn.close();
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

  /*
   * The "Creating…" that never stopped.
   *
   * A request made while the socket is down is queued rather than rejected,
   * deliberately: an approval pressed during a two-second daemon restart
   * should land. But the promise handed back had exactly one way to settle
   * besides a response -- `close()` -- and nothing called that while the
   * window was open. So when the daemon went away for good, every in-flight
   * call simply never finished: the New workspace button said "Creating…"
   * with no error, no timeout and no way back, which is what the reported
   * install looked like once its daemon had gone.
   */
  it('settles every waiting request when it gives up', async () => {
    const { conn, timers } = harness();
    last().open();

    const inFlight = conn.request('workspace.create', { name: 'Marketing' });
    // Watched, not awaited: an unsettled promise is the bug, so the test has
    // to be able to finish while it is still pending.
    let settled: 'pending' | 'rejected' = 'pending';
    const watched = inFlight.catch((err: unknown) => {
      settled = 'rejected';
      return err as Error;
    });

    last().drop();
    // Queued through the backoff, exactly as designed, and still waiting.
    await Promise.resolve();
    expect(settled).toBe('pending');

    for (let i = 0; i < 12; i += 1) {
      timers[timers.length - 1]?.fn();
      last().drop();
    }
    expect(conn.status()).toBe('failed');

    const err = await watched;
    expect(settled).toBe('rejected');
    expect(String((err as Error).message)).toMatch(/not|stopped/i);
    expect(conn.queuedRequests).toBe(0);
    conn.close();
  });

  it('refuses a new request outright once it has given up', async () => {
    const { conn, timers } = harness();
    for (let i = 0; i < 12; i += 1) {
      last().drop();
      timers[timers.length - 1]?.fn();
    }
    last().drop();
    expect(conn.status()).toBe('failed');

    // Nothing reconnects on its own from here, so queueing this would be
    // queueing it forever -- the same spinner, one press later.
    await expect(conn.request('workspace.create', { name: 'Marketing' })).rejects.toThrow(
      /not reachable/i,
    );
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

describe('resolveDaemonHttpUrl', () => {
  /*
   * The same lesson as the socket above, learned again by the image URLs.
   *
   * Attachments were requested with a root-relative `/attachments/<sha>`,
   * which in a shell resolves against `tauri://localhost` -- the webview's own
   * scheme interceptor, not the daemon. No request reached 127.0.0.1, so every
   * attached image in every thread rendered broken in the desktop app while
   * being perfectly fine in a browser, which is why it survived so long.
   */
  for (const origin of ['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost']) {
    it(`points at the daemon, not the shell (${origin})`, () => {
      expect(resolveDaemonHttpUrl('', origin)).toBe('http://127.0.0.1:8787');
    });
  }

  /* Served by the daemon: stay relative, and keep the cached same-origin GET. */
  it('stays relative when the daemon served the page', () => {
    expect(resolveDaemonHttpUrl('', 'http://192.168.1.40:8787')).toBe('');
  });

  it('follows an explicitly pointed daemon', () => {
    expect(resolveDaemonHttpUrl('?daemon=ws://elsewhere:9000', 'tauri://localhost')).toBe(
      'http://elsewhere:9000',
    );
  });

  it('upgrades to https when the socket is secure', () => {
    expect(resolveDaemonHttpUrl('?daemon=wss://remote.example', 'tauri://localhost')).toBe(
      'https://remote.example',
    );
  });

  /* A token on an <img> src lands in every log that records URLs. */
  it('does not carry the token into a content URL', () => {
    const url = resolveDaemonHttpUrl('?daemon=ws://remote:9000&token=secret', 'tauri://localhost');
    expect(url).not.toContain('secret');
  });
});

describe('a cloud computer that let go', () => {
  const door = (askDoor: () => Promise<Rest | null> = async () => null) => {
    FakeSocket.instances = [];
    const timers: Array<() => void> = [];
    const conn = new Connection({
      url: 'wss://quiet-otter.lobstack.cloud',
      token: null,
      socketFactory: (u, p) => new FakeSocket(u, p) as unknown as WebSocket,
      setTimer: (fn) => timers.push(fn),
      clearTimer: (n) => void timers.splice(n - 1, 1, () => undefined),
      reachable: async () => true,
      askDoor,
    });
    return { conn, timers };
  };

  it.each([[4408, 'asleep'], [4402, 'capped'], [4401, 'signed_out']] as const)('%i is %s, and nothing is tried again', async (code, status) => {
    const { conn, timers } = door();
    FakeSocket.instances[0]!.open();
    const waiting = conn.request('system.bootstrap', {} as never);
    FakeSocket.instances[0]!.drop(code);
    expect(conn.status()).toBe(status);
    expect(timers).toHaveLength(0);
    await expect(waiting).rejects.toMatchObject({ code: 'unreachable' });
    await expect(conn.request('system.bootstrap', {} as never)).rejects.toMatchObject({ code: 'unreachable' });
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('finds out from the door when the line broke before it could be told', async () => {
    const { conn, timers } = door(async () => 'asleep');
    FakeSocket.instances[0]!.open();
    FakeSocket.instances[0]!.drop();
    expect(conn.status()).toBe('reconnecting');
    timers.at(-1)!();
    FakeSocket.instances[1]!.drop();
    await vi.waitFor(() => expect(conn.status()).toBe('asleep'));
    for (const t of timers.slice(1)) t();
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('lets go by itself when nobody is there, and stays gone', async () => {
    const { conn, timers } = door();
    conn.rest();
    expect(conn.status()).toBe('connecting');
    FakeSocket.instances[0]!.open();
    conn.rest();
    expect(conn.status()).toBe('asleep');
    expect(timers).toHaveLength(0);
    await expect(conn.request('system.bootstrap', {} as never)).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('an ordinary break is still an ordinary break', async () => {
    const { conn } = door();
    FakeSocket.instances[0]!.open();
    FakeSocket.instances[0]!.drop(1001);
    expect(conn.status()).toBe('reconnecting');
  });

  it('asks only the page’s own address, and only believes the front door', async () => {
    const here = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('location', { origin: 'https://quiet-otter.lobstack.cloud' });
    try {
      expect(await askDoor('ws://127.0.0.1:8787', here)).toBeNull();
      expect(await askDoor('wss://elsewhere.example', here)).toBeNull();
      expect(here).not.toHaveBeenCalled();
      expect(await askDoor('wss://quiet-otter.lobstack.cloud', here)).toBeNull();
      const said = (status: number, headers: Record<string, string>) => askDoor('wss://quiet-otter.lobstack.cloud', async () => new Response(null, { status, headers }));
      expect(await said(409, { 'x-lobstack-asleep': '1' })).toBe('asleep');
      expect(await said(402, { 'x-lobstack-door': '1' })).toBe('capped');
      expect(await said(401, { 'x-lobstack-door': '1' })).toBe('signed_out');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
