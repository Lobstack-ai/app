import { describe, expect, it, vi } from 'vitest';
import { MAX_TERMINALS, TerminalHub, defaultShell, terminalEnv, type Pty, type SpawnPty } from './terminal.js';
import { terminalHandlers } from './rpcTerminal.js';
import { dispatch, type RpcDeps } from './rpc.js';

/** A pseudo-terminal that records what it was sent and prints on command. */
function fakePty(): { spawn: SpawnPty; ptys: Array<Pty & { sent: string[]; print(s: string): void; exit(code: number): void; size: [number, number]; killed: boolean; cwd: string }> } {
  const ptys: Array<Pty & { sent: string[]; print(s: string): void; exit(code: number): void; size: [number, number]; killed: boolean; cwd: string }> = [];
  const spawn: SpawnPty = (_file, _args, opts) => {
    let onData: (d: string) => void = () => undefined;
    let onExit: (e: { exitCode: number }) => void = () => undefined;
    const p = {
      pid: 4242,
      sent: [] as string[],
      size: [opts.cols, opts.rows] as [number, number],
      killed: false,
      cwd: opts.cwd,
      onData: (cb: (d: string) => void) => void (onData = cb),
      onExit: (cb: (e: { exitCode: number }) => void) => void (onExit = cb),
      write: (d: string) => void p.sent.push(d),
      resize: (c: number, r: number) => void (p.size = [c, r]),
      kill: () => void (p.killed = true),
      print: (s: string) => onData(s),
      exit: (code: number) => onExit({ exitCode: code }),
    };
    ptys.push(p);
    return p;
  };
  return { spawn, ptys };
}

function hubWith() {
  const events: Array<[string, unknown]> = [];
  const { spawn, ptys } = fakePty();
  // The order things are stopped in: the shell's tree by its pid, then the pty itself.
  const stops: string[] = [];
  const hub = new TerminalHub({ emit: (e: string, d: unknown) => void events.push([e, d]) } as never, spawn, {
    shell: () => ({ file: '/bin/bash', args: [] }),
    env: () => ({}),
    killTree: async (pid) => void stops.push(`tree ${pid}`),
  });
  return { hub, ptys, events, stops };
}

describe('the terminal hub', () => {
  it('opens a shell, sends what is typed, and batches what it prints', async () => {
    vi.useFakeTimers();
    try {
      const { hub, ptys, events } = hubWith();
      const t = hub.open({ cols: 120, rows: 30 });
      expect(t.title).toBe('bash');
      expect(ptys[0]!.size).toEqual([120, 30]);
      hub.input(t.terminalId, 'ls\r');
      expect(ptys[0]!.sent).toEqual(['ls\r']);

      ptys[0]!.print('a');
      ptys[0]!.print('b');
      ptys[0]!.print('c');
      expect(events.filter(([e]) => e === 'terminal.data')).toHaveLength(0);
      vi.advanceTimersByTime(20);
      expect(events.filter(([e]) => e === 'terminal.data')).toEqual([['terminal.data', { terminalId: t.terminalId, data: 'abc' }]]);

      // A window that reconnects gets the screen back.
      expect(hub.list()[0]!.scrollback).toBe('abc');

      hub.resize(t.terminalId, 9999, 1);
      expect(ptys[0]!.size).toEqual([500, 4]);

      ptys[0]!.exit(0);
      expect(events.at(-1)).toEqual(['terminal.exit', { terminalId: t.terminalId, exitCode: 0 }]);
      hub.close(t.terminalId);
      expect(hub.list()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('kills the shell when its tab is closed, and every shell when the daemon stops', async () => {
    const { hub, ptys } = hubWith();
    const a = hub.open({});
    hub.open({});
    await hub.close(a.terminalId);
    expect(ptys[0]!.killed).toBe(true);
    expect(ptys[1]!.killed).toBe(false);
    await hub.closeAll();
    expect(ptys[1]!.killed).toBe(true);
  });

  /*
   * PR #355's Windows runs: a sign-in's login (node.exe, then claude.exe, two
   * levels under the shell) kept running after its terminal closed, because
   * only the shell was stopped. The whole tree goes, found from the shell's
   * own pid, and before the pty lets go of it (after, the shell is gone and
   * nothing can be found from it).
   */
  it('ROOT CAUSE (a login outlives its terminal): closing stops the shell’s whole tree by its pid, then the pty', async () => {
    const { hub, ptys, stops, events } = hubWith();
    const t = hub.open({ signIn: true });
    const p = ptys[0]!;
    const kill = p.kill;
    p.kill = () => {
      stops.push('pty');
      kill();
    };
    const closing = hub.close(t.terminalId);
    // The tab is gone at once; the stopping is what is waited for.
    expect(hub.list()).toHaveLength(0);
    expect(events.at(-1)).toEqual(['terminal.closed', { terminalId: t.terminalId }]);
    await closing;
    expect(stops).toEqual([`tree ${p.pid}`, 'pty']);
  });

  it('does not follow an exited shell’s pid, which may be another program’s by now', async () => {
    const { hub, ptys, stops } = hubWith();
    const t = hub.open({});
    ptys[0]!.exit(0);
    await hub.close(t.terminalId);
    expect(stops).toEqual([]);
  });

  it('still lets go of the pty when stopping the tree fails', async () => {
    const { spawn, ptys } = fakePty();
    const hub = new TerminalHub({ emit: () => undefined } as never, spawn, {
      shell: () => ({ file: '/bin/bash', args: [] }),
      env: () => ({}),
      killTree: () => Promise.reject(new Error('taskkill is missing')),
    });
    const t = hub.open({});
    await expect(hub.close(t.terminalId)).resolves.toBeUndefined();
    expect(ptys[0]!.killed).toBe(true);
  });

  it(`stops at ${MAX_TERMINALS} terminals`, () => {
    const { hub } = hubWith();
    for (let i = 0; i < MAX_TERMINALS; i++) hub.open({});
    expect(() => hub.open({})).toThrow(/Close one/);
  });

  it('opens at home when the directory asked for is not there', () => {
    const { hub, ptys } = hubWith();
    hub.open({ cwd: '/definitely/not/a/dir' });
    expect(ptys[0]!.cwd).not.toBe('/definitely/not/a/dir');
  });

  it('says so when this build has no terminal', () => {
    const hub = new TerminalHub({ emit: () => undefined } as never, null);
    expect(hub.available()).toBe(false);
    expect(() => hub.open({})).toThrow(/native module/);
  });
});

describe("the bot feed", () => {
  it("streams a bot's command as it runs, and redacts a token even when it arrives in pieces", async () => {
    vi.useFakeTimers();
    try {
      const { hub, events } = hubWith();
      const live = hub.botCommand({ botId: 'bot_a', botName: 'Ada', threadId: 'th_1', command: 'pnpm test', cwd: '/w' });
      const start = events.find(([e]) => e === 'terminal.bot')![1] as { kind: string; entry: { command: string } };
      expect(start.kind).toBe('start');
      expect(start.entry.command).toBe('pnpm test');

      live.data('stdout', 'token sk-abcdefghij');
      live.data('stdout', 'klmnopqrstuvwxyz printed\n');
      live.data('stdout', 'ok\n');
      vi.advanceTimersByTime(100);
      live.end(0, false);

      const text = events
        .filter(([e, d]) => e === 'terminal.bot' && (d as { kind: string }).kind === 'data')
        .map(([, d]) => (d as { chunk: string }).chunk)
        .join('');
      expect(text).toContain('sk-[redacted]');
      expect(text).not.toContain('abcdefghijklmnop');
      expect(text).toContain('ok\n');
      expect(events.at(-1)).toEqual(['terminal.bot', { kind: 'end', id: expect.any(String), exitCode: 0, timedOut: false }]);

      const [entry] = hub.botHistory();
      expect(entry).toMatchObject({ botName: 'Ada', done: true, exitCode: 0 });
      expect(entry!.output).toContain('ok');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('who may open one', () => {
  it('refuses a person who reached a shared workspace from another computer', async () => {
    const { hub } = hubWith();
    // An admin, even: the role does not matter, where they sit does.
    const deps = { terminal: hub, caller: { name: 'Sam', role: 'admin', kind: 'person' } } as unknown as RpcDeps;
    await expect(Promise.resolve().then(() => terminalHandlers['terminal.open']({}, deps))).rejects.toThrow(/someone else's computer/);
    expect(() => terminalHandlers['terminal.list']({} as never, deps)).toThrow(/someone else's computer/);
    expect(() => terminalHandlers['terminal.botHistory']({} as never, deps)).toThrow(/someone else's computer/);
  });

  /*
   * The owner arrives WITH a caller: wsServer stamps `caller ?? owner` on every
   * connection, so a test that leaves `caller` out is not how the owner is
   * seen. 0.11.3 refused this exact shape: "Only the person at this computer
   * can open its terminal", said to the person at the computer.
   */
  it('lets the person at this computer open one, arriving as the owner', async () => {
    const { hub } = hubWith();
    const deps = { terminal: hub, caller: { name: 'Dan', role: 'admin', kind: 'owner' } } as unknown as RpcDeps;
    const t = await terminalHandlers['terminal.open']({ cols: 80, rows: 24 }, deps);
    expect(t.botId).toBeNull();
    expect(terminalHandlers['terminal.list']({} as never, deps)).toMatchObject({ available: true, terminals: [{ terminalId: t.terminalId }] });
    expect(() => terminalHandlers['terminal.botHistory']({} as never, deps)).not.toThrow();
  });

  it('opens for the owner through dispatch, the way a window calls it', async () => {
    const { hub } = hubWith();
    const deps = { terminal: hub } as unknown as RpcDeps;
    const owner = { name: 'Dan', role: 'admin', kind: 'owner' } as const;
    const t = (await dispatch('terminal.open', { cols: 80, rows: 24 }, deps, owner)) as { terminalId: string };
    expect(await dispatch('terminal.list', {}, deps, owner)).toMatchObject({ terminals: [{ terminalId: t.terminalId }] });
    await expect(dispatch('terminal.list', {}, deps, { ...owner, kind: 'person' })).rejects.toThrow(/someone else's computer/);
  });

  it('still works with no caller at all (tests, the in-process client)', async () => {
    const { hub } = hubWith();
    const deps = { terminal: hub } as unknown as RpcDeps;
    const t = await terminalHandlers['terminal.open']({ cols: 80, rows: 24 }, deps);
    expect(t.botId).toBeNull();
  });
});

describe('the shell and its environment', () => {
  it('uses PowerShell on Windows and the login shell on macOS', () => {
    expect(defaultShell({ SystemRoot: 'C:\\Windows' }, 'win32').file).toMatch(/powershell\.exe$/i);
    expect(defaultShell({ SHELL: '/bin/sh' }, 'darwin').args).toEqual(['-l']);
  });

  it("keeps the person's variables and drops the daemon's own", () => {
    const env = terminalEnv({ PATH: '/usr/bin', OPENAI_API_KEY: 'theirs', HARNESS_TOKEN: 'daemon', HOME: '/h' });
    expect(env.PATH).toBe('/usr/bin');
    expect(env.OPENAI_API_KEY).toBe('theirs');
    expect(env.HARNESS_TOKEN).toBeUndefined();
    expect(env.TERM).toBe('xterm-256color');
  });
});

describe("a bot's shell command, live", () => {
  it('hands its output to the live hook as it prints, then its exit code', async () => {
    const { buildShellTool } = await import('./shellTool.js');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const cwd = mkdtempSync(join(tmpdir(), 'live-'));
    const seen: string[] = [];
    let ended: [number | null, boolean] | null = null;
    const tool = buildShellTool({
      repo: { id: 'repo_1', name: 'demo' } as never,
      cwd,
      branch: 'lob/t',
      live: (command) => {
        seen.push(`$ ${command}`);
        return { data: (_s, chunk) => void seen.push(chunk), end: (code, timedOut) => void (ended = [code, timedOut]) };
      },
    });
    const command = process.platform === 'win32' ? 'echo one && echo two' : 'echo one; echo two';
    const out = (await tool.handler({ command }, { detail: () => undefined } as never)) as { ok: boolean };
    expect(out.ok).toBe(true);
    expect(seen[0]).toBe(`$ ${command}`);
    expect(seen.slice(1).join('')).toMatch(/one\s+two/);
    expect(ended).toEqual([0, false]);
  });
});
