import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeDaemon, runUpdate, updateChannel, type UpdateState } from './platform.js';

/**
 * The update affordance has exactly one job: never finish quietly.
 *
 * It shipped as a section that rendered only when the build had a channel, and
 * since no release has ever been built with the updater secrets, it rendered
 * nowhere. From the outside that is indistinguishable from a control that does
 * nothing — so these tests pin the three answers the UI now branches on, and
 * pin that every exit from `runUpdate` reports a state.
 */

const KEY = '__TAURI_INTERNALS__';

type Shell = { invoke?: (cmd: string, args?: unknown) => Promise<unknown> };
const w = globalThis as Record<string, unknown>;

function asShell(invoke: Shell['invoke']): void {
  w[KEY] = { invoke };
}

afterEach(() => {
  delete w[KEY];
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe('updateChannel', () => {
  it('is browser outside a shell, so Settings shows nothing at all', async () => {
    await expect(updateChannel()).resolves.toBe('browser');
  });

  it('is ready when the shell says it has an endpoint', async () => {
    asShell(async (cmd) => (cmd === 'update_channel' ? true : undefined));
    await expect(updateChannel()).resolves.toBe('ready');
  });

  it('is unconfigured when the shell says it has none', async () => {
    asShell(async () => false);
    await expect(updateChannel()).resolves.toBe('unconfigured');
  });

  it('is unconfigured, not ready, when the shell cannot answer', async () => {
    asShell(async () => {
      throw new Error('no such command');
    });
    await expect(updateChannel()).resolves.toBe('unconfigured');
  });
});

describe('runUpdate', () => {
  it('reports a failure rather than nothing when there is no shell', async () => {
    const seen: UpdateState[] = [];
    await runUpdate((s) => seen.push(s));
    expect(seen).toEqual([
      {
        kind: 'failed',
        phase: 'checking',
        message: 'updates are only available in the desktop app',
      },
    ]);
  });

  it('says it is current when the endpoint offers nothing', async () => {
    asShell(async () => true);
    vi.doMock('@tauri-apps/plugin-updater', () => ({ check: async () => null }));
    const { runUpdate: fresh } = await import('./platform.js');

    const seen: UpdateState[] = [];
    await fresh((s) => seen.push(s));
    expect(seen.map((s) => s.kind)).toEqual(['checking', 'current']);
  });

  it('blames the check, and names the cause, when the check throws', async () => {
    asShell(async () => true);
    vi.doMock('@tauri-apps/plugin-updater', () => ({
      check: async () => {
        throw new Error('Could not fetch a valid release JSON');
      },
    }));
    const { runUpdate: fresh } = await import('./platform.js');

    const seen: UpdateState[] = [];
    await fresh((s) => seen.push(s));
    const last = seen.at(-1);
    expect(last).toEqual({
      kind: 'failed',
      phase: 'checking',
      message: 'Could not fetch a valid release JSON',
    });
  });

  it('blames the download, not the check, when the payload fails to verify', async () => {
    asShell(async () => true);
    vi.doMock('@tauri-apps/plugin-updater', () => ({
      check: async () => ({
        version: '0.3.0',
        download: async () => {
          throw new Error('signature verification failed');
        },
        install: async () => undefined,
      }),
    }));
    const { runUpdate: fresh } = await import('./platform.js');

    const seen: UpdateState[] = [];
    await fresh((s) => seen.push(s));
    expect(seen.map((s) => s.kind)).toEqual(['checking', 'available', 'downloading', 'failed']);
    const last = seen.at(-1);
    expect(last).toMatchObject({ kind: 'failed', phase: 'downloading' });
    // The original text survives translation -- a message nobody can paste
    // into an issue is only half a message.
    expect((last as { message: string }).message).toContain('signature verification failed');
  });

  /*
   * THE ORDER IS THE FIX.
   *
   * `install()` hands the NSIS installer to `ShellExecuteW` and then calls
   * `std::process::exit(0)`, which runs no destructor and never reaches the
   * shell's `RunEvent::Exit` -- the only place the daemon was ever stopped. So
   * the daemon was still running, with `better_sqlite3.node` mapped into it,
   * when the installer started overwriting the install directory, and NSIS
   * stopped on "Error opening file for writing". No Windows update had ever
   * succeeded.
   *
   * Nothing about that is visible in a state sequence, which is why the two
   * tests below assert on the call order instead. `downloadAndInstall` would
   * pass every other test in this file and reintroduce the bug.
   */
  it('stops the daemon after downloading and before installing', async () => {
    const calls: string[] = [];
    asShell(async (cmd) => {
      calls.push(`invoke:${cmd}`);
      return true;
    });
    vi.doMock('@tauri-apps/plugin-updater', () => ({
      check: async () => ({
        version: '0.5.0',
        download: async () => {
          calls.push('download');
        },
        install: async () => {
          calls.push('install');
        },
      }),
    }));
    const { runUpdate: fresh } = await import('./platform.js');

    await fresh(() => {});
    expect(calls).toEqual(['download', 'invoke:stop_daemon_for_update', 'install']);
  });

  it('installs anyway when the shell is too old to stop its daemon', async () => {
    const calls: string[] = [];
    asShell(async (cmd) => {
      if (cmd === 'stop_daemon_for_update') throw new Error('unknown command');
      calls.push(`invoke:${cmd}`);
      return true;
    });
    vi.doMock('@tauri-apps/plugin-updater', () => ({
      check: async () => ({
        version: '0.5.0',
        download: async () => {
          calls.push('download');
        },
        install: async () => {
          calls.push('install');
        },
      }),
    }));
    const { runUpdate: fresh } = await import('./platform.js');

    const seen: UpdateState[] = [];
    await fresh((s) => seen.push(s));
    // The job object still kills the daemon when the shell exits, and the
    // installer still has its own check. Refusing to install because the tidy
    // path was unavailable would be strictly worse than what this replaced.
    expect(calls).toEqual(['download', 'install']);
    expect(seen.at(-1)).toEqual({ kind: 'restart' });
  });
});

describe('codeSigning', () => {
  it('is signed only when the release build said so', async () => {
    const { codeSigning } = await import('./platform.js');
    expect(codeSigning('true')).toBe('signed');
    expect(codeSigning('n/a')).toBe('not-applicable');
    /* A local build, and a release cut before the certificates, set nothing
       or 'false'. Both are unsigned, and both must say so. */
    expect(codeSigning('false')).toBe('unsigned');
    expect(codeSigning(undefined)).toBe('unsigned');
    expect(codeSigning('')).toBe('unsigned');
  });
});


/**
 * Proving a daemon before it is saved.
 *
 * WHY THESE EXIST. The setting this feeds is "where does this app connect", and
 * it takes effect at the next launch. So a value that is accepted and wrong
 * fails detached from the change that caused it -- a person types an address,
 * sees it saved, quits, and reopens to a window that will not connect, with
 * nothing on screen tying the two events together. `probeDaemon` is the thing
 * that stops that, which makes it worth pinning.
 *
 * THE TWO STEPS ARE THE POINT. A browser WebSocket cannot read the HTTP status
 * of a failed handshake -- it gets an error event and nothing else -- so a
 * one-step probe can only ever say "could not connect" and send somebody to
 * check the wrong thing. The HTTP call separates "nothing is there" from "it
 * refused your token", and these tests assert the MESSAGES, not just the
 * booleans, because the message is the entire value of the split.
 */
describe('probeDaemon', () => {
  class FakeSocket {
    static mode: 'open' | 'error' | 'legacy' = 'open';
    static built: string[] = [];
    static offered: string[][] = [];
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    constructor(url: string, protocols: string[] = []) {
      FakeSocket.built.push(url);
      FakeSocket.offered.push(protocols);
      globalThis.setTimeout(() => {
        // `legacy` is a daemon from before the subprotocol: only `?token=` works.
        const opens = FakeSocket.mode === 'open' || (FakeSocket.mode === 'legacy' && url.includes('token='));
        if (opens) this.onopen?.();
        else this.onerror?.();
      }, 0);
    }
    close(): void {
      this.closed = true;
      this.onclose?.();
    }
  }

  const healthy = (version = '0.5.0') =>
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, version }) }));

  function stub(fetchImpl: unknown, mode: 'open' | 'error' | 'legacy' = 'open'): void {
    FakeSocket.mode = mode;
    FakeSocket.built = [];
    FakeSocket.offered = [];
    vi.stubGlobal('fetch', fetchImpl);
    vi.stubGlobal('WebSocket', FakeSocket);
  }

  it('refuses an address that is not a websocket URL before touching the network', async () => {
    const fetchSpy = healthy();
    stub(fetchSpy);
    const result = await probeDaemon('https://bots.example.com', 'tok');
    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses an empty token before touching the network', async () => {
    const fetchSpy = healthy();
    stub(fetchSpy);
    const result = await probeDaemon('wss://bots.example.com', '   ');
    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('derives the http base from the socket scheme, and asks /healthz', async () => {
    const fetchSpy = healthy();
    stub(fetchSpy);
    await probeDaemon('wss://bots.example.com', 'tok');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://bots.example.com/healthz',
      expect.anything(),
    );

    const plain = healthy();
    stub(plain);
    await probeDaemon('ws://192.168.1.40:8787', 'tok');
    expect(plain).toHaveBeenCalledWith('http://192.168.1.40:8787/healthz', expect.anything());
  });

  it('blames the ADDRESS when nothing answers, and does not mention the token', async () => {
    stub(vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
    const result = await probeDaemon('wss://nope.example.com', 'tok');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('Nothing answered');
    /* The whole reason for step one. A token complaint here sends a person to
       re-read a secret that was never the problem. */
    expect(result.error.toLowerCase()).not.toContain('token');
  });

  it('blames the TOKEN when the daemon answers but the socket is refused', async () => {
    stub(healthy(), 'error');
    const result = await probeDaemon('wss://bots.example.com', 'wrong');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('refused this token');
  });

  it('passes when the socket opens, and reports the version it found', async () => {
    stub(healthy('0.6.1'));
    const result = await probeDaemon('wss://bots.example.com', 'tok');
    expect(result).toEqual({ ok: true, version: '0.6.1' });
  });

  it('sends the token in the subprotocol header, never the URL', async () => {
    stub(healthy());
    await probeDaemon('wss://bots.example.com', 'abc_DEF-123');
    expect(FakeSocket.built).toEqual(['wss://bots.example.com']);
    expect(FakeSocket.offered[0]).toEqual(['lobstack.v1', 'auth.abc_DEF-123']);
  });

  it('falls back to the URL for a daemon from before the subprotocol', async () => {
    stub(healthy(), 'legacy');
    const result = await probeDaemon('wss://bots.example.com/?ws=1', 'tok');
    expect(result.ok).toBe(true);
    expect(FakeSocket.built[1]).toBe('wss://bots.example.com/?ws=1&token=tok');
  });

  it('a token that cannot be a header value goes only in the URL, encoded', async () => {
    stub(healthy(), 'legacy');
    await probeDaemon('wss://bots.example.com', 'a/b+c=');
    expect(FakeSocket.offered[0]).toEqual(['lobstack.v1']);
    expect(FakeSocket.built).toContain('wss://bots.example.com/?token=a%2Fb%2Bc%3D');
  });

  it('does not let a non-200 count as a daemon', async () => {
    stub(vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })));
    const result = await probeDaemon('wss://proxy.example.com', 'tok');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('502');
  });
});
