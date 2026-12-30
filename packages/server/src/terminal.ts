/**
 * The integrated terminal: real shells in a bot's working copy, and a live
 * feed of the commands bots run.
 *
 * Two things, one panel, the way an editor with an agent shows them:
 *
 *  1. SESSIONS. A pseudo-terminal per tab, running the person's own shell
 *     (PowerShell on Windows, their login shell elsewhere) in the directory a
 *     bot works in for that conversation: the repository worktree when the bot
 *     has a repository, else its scratch directory, else home. Input and
 *     resizes come in over the socket; output goes out as `terminal.data`,
 *     batched so a `yes` loop is a few events a second rather than thousands.
 *     Each keeps the tail of what it printed so a window that reconnects, or
 *     reopens the panel, sees the screen it left.
 *
 *  2. THE BOT FEED. Every `shell` tool call a bot makes is announced as it
 *     starts, streamed as it prints, and closed with its exit code
 *     (`terminal.bot`), so the person watches the build run instead of reading
 *     its output in a card when it is over. Passed through `redact` line by
 *     line on the way out, the same as the stored result: a build log can
 *     print a token, and these events reach every window in the workspace.
 *
 * A terminal is the whole computer, as the person who started the daemon. So
 * only that person opens one: a caller who reached a shared workspace from
 * elsewhere is refused (rpcTerminal.ts), and nothing here is offered to a bot.
 * Bots keep running commands through `shell`, one approved command at a time.
 */

import { inRoom, roomPath } from '@harness/runtime';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { BotShellEntry, Id, TerminalInfo } from '@harness/core';
import type { EventBus } from './bus.js';
import { redact } from './vault.js';
import { killProcessTree } from './processTree.js';

export type { BotShellEntry, TerminalInfo };

/** The slice of node-pty this uses. Injected, so tests run without a native module. */
export interface Pty {
  onData(cb: (data: string) => void): { dispose(): void } | void;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose(): void } | void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  readonly pid: number;
}
export type SpawnPty = (
  file: string,
  /** On Windows, also a whole command line: cmd reads its own. */
  args: string[] | string,
  opts: { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv },
) => Pty;

/** What a shell tool call reports while it runs. */
export interface ShellLive {
  data(stream: 'stdout' | 'stderr', chunk: string): void;
  end(exitCode: number | null, timedOut: boolean): void;
}

export const MAX_TERMINALS = 8;
/** Kept per terminal for a window that reattaches. */
const SCROLLBACK_CHARS = 200_000;
/** Kept of the bot feed, across all bots. */
const BOT_FEED_ENTRIES = 40;
const BOT_ENTRY_CHARS = 60_000;
/** Output is gathered for this long before it is sent. */
const FLUSH_MS = 16;

interface Session {
  info: TerminalInfo;
  pty: Pty;
  scrollback: string;
  pending: string;
  timer: ReturnType<typeof setTimeout> | null;
}

/** The person's shell: PowerShell on Windows, their own shell elsewhere. */
export function defaultShell(env: NodeJS.ProcessEnv = process.env, platform = process.platform): { file: string; args: string[] } {
  if (platform === 'win32') {
    const root = env.SystemRoot ?? 'C:\\Windows';
    const pwsh = [env.ProgramFiles && `${env.ProgramFiles}\\PowerShell\\7\\pwsh.exe`].filter(Boolean) as string[];
    for (const p of pwsh) if (existsSync(p)) return { file: p, args: ['-NoLogo'] };
    return { file: `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, args: ['-NoLogo'] };
  }
  const shell = env.SHELL && existsSync(env.SHELL) ? env.SHELL : existsSync('/bin/zsh') && platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
  // A login shell on macOS, as Terminal.app and editors start one, so PATH has
  // what the person's profile adds (Homebrew, nvm, pnpm).
  return { file: shell, args: platform === 'darwin' ? ['-l'] : [] };
}

/**
 * The environment a terminal starts with: the person's, without the daemon's
 * own variables. Unlike a bot's command (`cleanEnv`), the person's keys stay:
 * this is their shell, and a `git push` or `npm publish` they type should
 * behave the way it does in any other terminal of theirs.
 */
export function terminalEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('HARNESS_') || k === 'ELECTRON_RUN_AS_NODE') continue;
    out[k] = v;
  }
  const path = roomPath(out.PATH);
  if (path) out.PATH = path;
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  out.TERM_PROGRAM = 'Lobstack';
  return out;
}

const clampDim = (n: unknown, lo: number, hi: number, d: number): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
};

/** Text held for redaction until its line ends, so a token is never split across two events. */
class LineRedactor {
  private rest = '';
  push(chunk: string): string {
    const text = this.rest + chunk;
    const cut = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
    if (cut < 0) {
      // A very long line with no end (a progress bar) is let through rather than held forever.
      if (text.length > 4096) {
        this.rest = '';
        return redact(text);
      }
      this.rest = text;
      return '';
    }
    this.rest = text.slice(cut + 1);
    return redact(text.slice(0, cut + 1));
  }
  flush(): string {
    const out = this.rest ? redact(this.rest) : '';
    this.rest = '';
    return out;
  }
}

export class TerminalHub {
  private readonly sessions = new Map<string, Session>();
  private readonly feed: BotShellEntry[] = [];

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly spawn: SpawnPty | null,
    private readonly opts: {
      shell?: () => { file: string; args: string[] };
      env?: () => NodeJS.ProcessEnv;
      /** Stops a shell's whole process tree by its pid (processTree.ts); injected in tests. */
      killTree?: (pid: number) => Promise<void>;
    } = {},
  ) {}

  /** False when this build has no PTY (the native module did not load). */
  available(): boolean {
    return this.spawn !== null;
  }

  list(): Array<TerminalInfo & { scrollback: string }> {
    return [...this.sessions.values()].map((s) => ({ ...s.info, scrollback: s.scrollback }));
  }

  open(input: { cwd?: string | null; title?: string; botId?: Id | null; threadId?: Id | null; cols?: number; rows?: number; signIn?: boolean; /** A program instead of a shell. */ program?: { file: string; args: string[] | string; env: NodeJS.ProcessEnv; run: NonNullable<TerminalInfo['run']>; /** Lines that are about the debugger, not the program. */ hide?: RegExp } }): TerminalInfo {
    if (!this.spawn) throw new Error('This build has no terminal: its native module did not load.');
    if (this.sessions.size >= MAX_TERMINALS) {
      throw new Error(`${MAX_TERMINALS} terminals are open. Close one to open another.`);
    }
    const { program } = input;
    const shell = program ?? (this.opts.shell ?? defaultShell)();
    const cwd = input.cwd && existsSync(input.cwd) ? input.cwd : homedir();
    const cols = clampDim(input.cols, 10, 500, 100);
    const rows = clampDim(input.rows, 4, 200, 24);
    const start = typeof shell.args === 'string' ? { file: shell.file, args: shell.args } : inRoom(shell.file, shell.args);
    const pty = this.spawn(start.file, start.args, { name: 'xterm-256color', cols, rows, cwd, env: program?.env ?? (this.opts.env ?? terminalEnv)() });
    const terminalId = `term_${randomBytes(6).toString('hex')}`;
    const info: TerminalInfo = {
      terminalId,
      title: input.title?.trim() || shellName(shell.file),
      cwd,
      shell: shell.file,
      botId: input.botId ?? null,
      threadId: input.threadId ?? null,
      createdAt: new Date().toISOString(),
      exited: false,
      exitCode: null,
      ...(input.signIn ? { signIn: true } : {}),
      ...(program ? { run: program.run } : {}),
    };
    const session: Session = { info, pty, scrollback: '', pending: '', timer: null };
    this.sessions.set(terminalId, session);

    pty.onData((raw) => {
      const data = program?.hide ? raw.replace(program.hide, '') : raw;
      session.scrollback = (session.scrollback + data).slice(-SCROLLBACK_CHARS);
      session.pending += data;
      if (!session.timer) session.timer = setTimeout(() => this.flush(session), FLUSH_MS);
    });
    pty.onExit(({ exitCode }) => {
      this.flush(session);
      session.info.exited = true;
      session.info.exitCode = exitCode;
      this.bus.emit('terminal.exit', { terminalId, exitCode });
    });
    this.bus.emit('terminal.opened', { terminal: info });
    return info;
  }

  private flush(s: Session): void {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (!s.pending) return;
    const data = s.pending;
    s.pending = '';
    this.bus.emit('terminal.data', { terminalId: s.info.terminalId, data });
  }

  private need(terminalId: string): Session {
    const s = this.sessions.get(terminalId);
    if (!s) throw new Error('That terminal is closed.');
    return s;
  }

  input(terminalId: string, data: string): void {
    const s = this.need(terminalId);
    if (!s.info.exited) s.pty.write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    const s = this.need(terminalId);
    if (!s.info.exited) s.pty.resize(clampDim(cols, 10, 500, 100), clampDim(rows, 4, 200, 24));
  }

  /**
   * Close a terminal and stop everything that runs in it: the shell, and
   * whatever was started in it however deep (a sign-in's login, a dev server).
   * The tab is gone at once; the promise resolves once the tree is stopped, so
   * a caller replacing a sign-in can wait for the old login to let go of its
   * port first. Never rejects.
   */
  close(terminalId: string): Promise<void> {
    const s = this.sessions.get(terminalId);
    if (!s) return Promise.resolve();
    this.sessions.delete(terminalId);
    if (s.timer) clearTimeout(s.timer);
    this.bus.emit('terminal.closed', { terminalId });
    // An exited shell's pid may already be someone else's: only a live one is followed down.
    if (s.info.exited) return Promise.resolve();
    const releasePty = (): void => {
      try {
        s.pty.kill();
      } catch {
        /* already gone */
      }
    };
    // The tree first, by the shell's pid: once node-pty lets go of the console the shell is gone and its children can't be found from it.
    return (this.opts.killTree ?? killProcessTree)(s.pty.pid).then(releasePty, releasePty);
  }

  /** Stop what runs in one and leave what it printed: its end is told as any other. */
  async stop(terminalId: string): Promise<void> {
    const s = this.sessions.get(terminalId);
    if (!s || s.info.exited) return;
    await (this.opts.killTree ?? killProcessTree)(s.pty.pid).catch(() => undefined);
  }

  /** On daemon stop: no shell, nor anything started in one, outlives the app that opened it. */
  closeAll(): Promise<void> {
    return Promise.all([...this.sessions.keys()].map((id) => this.close(id))).then(() => undefined);
  }

  /* ---------------- the bot feed ---------------- */

  botHistory(): BotShellEntry[] {
    return this.feed.map((e) => ({ ...e }));
  }

  /** Called by the shell tool as a command starts; returns where its output goes. */
  botCommand(input: { botId: Id; botName: string; threadId: Id; command: string; cwd: string }): ShellLive {
    const entry: BotShellEntry = {
      id: `bsh_${randomBytes(6).toString('hex')}`,
      ...input,
      command: redact(input.command),
      startedAt: new Date().toISOString(),
      output: '',
      exitCode: null,
      timedOut: false,
      done: false,
    };
    this.feed.push(entry);
    while (this.feed.length > BOT_FEED_ENTRIES) this.feed.shift();
    this.bus.emit('terminal.bot', { kind: 'start', entry: { ...entry } });

    const lines = new LineRedactor();
    let pending = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = (): void => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!pending) return;
      const chunk = pending;
      pending = '';
      entry.output = (entry.output + chunk).slice(-BOT_ENTRY_CHARS);
      this.bus.emit('terminal.bot', { kind: 'data', id: entry.id, chunk });
    };
    return {
      data: (_stream, chunk) => {
        if (entry.done) return;
        pending += lines.push(chunk);
        if (pending && !timer) timer = setTimeout(send, FLUSH_MS * 4);
      },
      end: (exitCode, timedOut) => {
        if (entry.done) return;
        pending += lines.flush();
        send();
        entry.done = true;
        entry.exitCode = exitCode;
        entry.timedOut = timedOut;
        this.bus.emit('terminal.bot', { kind: 'end', id: entry.id, exitCode, timedOut });
      },
    };
  }
}

function shellName(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file;
  return base.replace(/\.exe$/i, '');
}

/**
 * node-pty, if this build has it. A failure to load is reported as "no
 * terminal" rather than taking the daemon down: the app works without one.
 */
export async function loadPty(): Promise<SpawnPty | null> {
  try {
    const mod = (await import('@lydell/node-pty')) as unknown as { spawn: SpawnPty; default?: { spawn: SpawnPty } };
    const spawn = mod.spawn ?? mod.default?.spawn;
    return typeof spawn === 'function' ? spawn : null;
  } catch {
    return null;
  }
}
