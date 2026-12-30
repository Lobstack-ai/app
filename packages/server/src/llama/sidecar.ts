/**
 * llama-server, run by the daemon.
 *
 * The daemon spawns it, not the desktop shell, so it is the daemon's child:
 * on Windows it inherits the shell's job object (`tie_to_this_process`) and
 * dies with the app however the app ends, and the cloud runner and the box --
 * which have no desktop shell -- run it the same way.
 *
 *   start    a free port on 127.0.0.1, never another interface; waits for
 *            `/health` to answer 200 (503 while the model loads).
 *   crash    restarted on the same port, after 1s, 2s, 4s ... at most five
 *            times in five minutes; then it stays down and says why (the end
 *            of its log), rather than looping forever on a broken model.
 *   stop     on shutdown, before an update, before its files are replaced:
 *            asked to stop, then killed after five seconds, and waited for.
 *            Windows will not replace a DLL a running process holds open,
 *            which is lesson #1 of the local models plan.
 *   log      its own file in the logs folder, `llama-server.log`, rolled over
 *            at 10 MB. Never the daemon's log: a model load is thousands of
 *            lines.
 *   orphans  its pid is written to a file. A server left running by a daemon
 *            that was killed outright is found by that file on the next start
 *            and stopped, once its command line shows it is ours.
 */

import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type WriteStream } from 'node:fs';
import { createServer } from 'node:net';
import { totalmem } from 'node:os';
import { basename, delimiter, dirname } from 'node:path';

export type SidecarState = 'stopped' | 'starting' | 'loading' | 'ready' | 'crashed' | 'failed';

export interface SidecarStatus {
  state: SidecarState;
  /** `http://127.0.0.1:<port>` once a port is chosen. */
  url: string | null;
  pid: number | null;
  /** The model file it serves, and the name the API lists it under. */
  model: string | null;
  alias: string | null;
  restarts: number;
  /** Why it is not running, in the server's own last words. */
  error: string | null;
  logFile: string;
}

export interface SidecarOptions {
  /** llama-server(.exe). */
  server: string;
  /** Before the server's own arguments. Tests run a fake server as `node fake.mjs`. */
  prefixArgs?: string[];
  /** Folders with the build's shared libraries, put on the library path. */
  libDirs?: string[];
  model: string;
  /** The name `/v1/models` lists it under. */
  alias: string;
  contextSize?: number;
  /** Layers to put on the GPU; 999 is "all of them", 0 is the CPU. */
  gpuLayers?: number;
  extraArgs?: string[];
  logFile: string;
  pidFile: string;
  /** The port to use, chosen beforehand so the engine knows it; another is chosen if it is taken. */
  port?: number;
  /** How long a model may take to load. Big models on slow disks take minutes. */
  healthTimeoutMs?: number;
  maxRestarts?: number;
  restartWindowMs?: number;
  restartDelayMs?: number;
  fetchImpl?: typeof fetch;
}

const LOG_LIMIT = 10 * 1024 * 1024;

/**
 * Memory, in MB, for the prompts llama-server keeps so a conversation it saw
 * before starts faster. Left unset, it keeps up to 8192 MB on top of the model,
 * whatever the computer has: on 2026-12-26 a 0.6 GB model grew until an 8 GB
 * machine ran out and the system killed the server mid-job. A sixteenth of the
 * computer's memory, and never more than 2 GB.
 */
export function promptCacheMb(ramMb: number): number {
  return Math.min(2048, Math.max(0, Math.floor(ramMb / 16)));
}

/**
 * The most a model may think before each reply, in tokens. Whether it thinks
 * is left to its own template (llama-server's `--reasoning auto`), and Qwen's
 * do: on the hard test of 2026-12-27 that took Qwen3.8-27B from 12-14 of 20 to
 * 18-20, with this limit. Without one, a long thought can fill the whole reply
 * (localTuning.ts `LOCAL_MAX_TOKENS`) and the person gets an empty message.
 */
export const THINKING_TOKENS = 3000;

/** A port on 127.0.0.1 nobody is using right now. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The command line of `pid`, or '' when it cannot be read. */
function commandLine(pid: number): Promise<string> {
  if (process.platform === 'linux') {
    try {
      return Promise.resolve(readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '));
    } catch {
      return Promise.resolve('');
    }
  }
  const [cmd, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]]
      : ['ps', ['-p', String(pid), '-o', 'command=']];
  return new Promise((resolve) => {
    execFile(cmd as string, args as string[], { timeout: 15_000, windowsHide: true }, (err, out) => resolve(err ? '' : String(out)));
  });
}

/**
 * Stop a server a previous daemon left running, if the pid file names one.
 * Only a process whose command line names the recorded server is touched:
 * a pid can be reused by anything after a reboot.
 */
export async function stopOrphan(pidFile: string): Promise<boolean> {
  let rec: { pid?: number; server?: string };
  try {
    rec = JSON.parse(readFileSync(pidFile, 'utf8')) as { pid?: number; server?: string };
  } catch {
    return false;
  }
  rmSync(pidFile, { force: true });
  const pid = typeof rec.pid === 'number' ? rec.pid : 0;
  const server = typeof rec.server === 'string' ? basename(rec.server) : '';
  if (!pid || !server || pid === process.pid || !alive(pid)) return false;
  if (!(await commandLine(pid)).includes(server)) return false;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    return false;
  }
  for (let i = 0; i < 50 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 100));
  return true;
}

export class LlamaSidecar extends EventEmitter {
  private child: ChildProcess | null = null;
  private port = 0;
  private state: SidecarState = 'stopped';
  private stopping = false;
  private restarts: number[] = [];
  private lastError: string | null = null;
  private log: WriteStream | null = null;
  private tail: string[] = [];
  private restartTimer: NodeJS.Timeout | null = null;
  private exited: Promise<void> = Promise.resolve();

  constructor(private readonly opts: SidecarOptions) {
    super();
  }

  status(): SidecarStatus {
    return {
      state: this.state,
      url: this.port ? `http://127.0.0.1:${this.port}` : null,
      pid: this.child?.pid ?? null,
      model: this.opts.model,
      alias: this.opts.alias,
      restarts: this.restarts.length,
      error: this.lastError,
      logFile: this.opts.logFile,
    };
  }

  url(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}` : null;
  }

  private set(state: SidecarState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit('status', this.status());
  }

  private openLog(): WriteStream {
    if (this.log) return this.log;
    mkdirSync(dirname(this.opts.logFile), { recursive: true });
    try {
      if (statSync(this.opts.logFile).size > LOG_LIMIT) renameSync(this.opts.logFile, `${this.opts.logFile}.1`);
    } catch {
      /* no log yet */
    }
    this.log = createWriteStream(this.opts.logFile, { flags: 'a' });
    return this.log;
  }

  private note(line: string): void {
    this.openLog().write(`[${new Date().toISOString()}] [lobstack] ${line}\n`);
  }

  private args(): string[] {
    const o = this.opts;
    return [
      ...(o.prefixArgs ?? []),
      '--host', '127.0.0.1',
      '--port', String(this.port),
      '--model', o.model,
      '--alias', o.alias,
      // The model's own chat template, which is what makes tool calls parse.
      '--jinja',
      '--ctx-size', String(o.contextSize ?? 16384),
      '--n-gpu-layers', String(o.gpuLayers ?? 999),
      '--cache-ram', String(promptCacheMb(totalmem() / 1024 / 1024)),
      '--reasoning-budget', String(THINKING_TOKENS),
      ...(o.extraArgs ?? []),
    ];
  }

  private env(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    const dirs = this.opts.libDirs ?? [];
    if (dirs.length === 0) return env;
    // Windows looks for DLLs on PATH (and beside the exe); Linux and macOS on their own variables.
    const key = process.platform === 'win32' ? (Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH') : process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH';
    env[key] = [...dirs, env[key]].filter(Boolean).join(delimiter);
    return env;
  }

  /** Start it and wait until it answers, or throw with what it said. */
  async start(): Promise<SidecarStatus> {
    if (this.child) return this.status();
    if (!existsSync(this.opts.server)) throw new Error(`The local model server is not installed (${this.opts.server}).`);
    if (!existsSync(this.opts.model)) throw new Error(`The model file is not there: ${this.opts.model}`);
    await stopOrphan(this.opts.pidFile);
    this.stopping = false;
    this.lastError = null;
    if (!this.port) this.port = this.opts.port ?? 0;
    if (!this.port || !(await portIsFree(this.port))) this.port = await freePort();
    this.spawnOnce();
    await this.waitHealthy();
    return this.status();
  }

  private spawnOnce(): void {
    const log = this.openLog();
    this.note(`starting ${basename(this.opts.server)} on 127.0.0.1:${this.port} with ${basename(this.opts.model)}`);
    this.set('starting');
    const child = spawn(this.opts.server, this.args(), {
      cwd: dirname(this.opts.server),
      env: this.env(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    const keep = (d: Buffer): void => {
      log.write(d);
      this.tail.push(...d.toString().split(/\r?\n/).filter(Boolean));
      if (this.tail.length > 20) this.tail.splice(0, this.tail.length - 20);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    if (child.pid) {
      // What its command line will show: the server, or (a fake one in tests) the script it runs.
      const server = this.opts.prefixArgs?.[0] ?? this.opts.server;
      writeFileSync(this.opts.pidFile, JSON.stringify({ pid: child.pid, server, port: this.port, startedAt: new Date().toISOString() }));
    }
    this.exited = new Promise<void>((resolve) => {
      child.once('exit', (code, signal) => {
        this.child = null;
        rmSync(this.opts.pidFile, { force: true });
        this.note(`exited (${signal ?? `code ${code}`})`);
        resolve();
        if (this.stopping) {
          this.set('stopped');
          return;
        }
        this.lastError = this.tail.slice(-3).join(' ').slice(0, 500) || `It stopped (${signal ?? `code ${code}`}).`;
        this.crashed();
      });
      child.once('error', (err) => {
        this.lastError = err.message;
        this.note(`could not start: ${err.message}`);
      });
    });
  }

  private crashed(): void {
    const now = Date.now();
    const windowMs = this.opts.restartWindowMs ?? 5 * 60_000;
    this.restarts = this.restarts.filter((t) => now - t < windowMs);
    if (this.restarts.length >= (this.opts.maxRestarts ?? 5)) {
      this.note('stopped restarting: it crashed too often');
      this.set('failed');
      return;
    }
    this.set('crashed');
    const delay = (this.opts.restartDelayMs ?? 1000) * 2 ** this.restarts.length;
    this.restarts.push(now);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopping) return;
      this.spawnOnce();
      this.waitHealthy().catch(() => undefined);
    }, Math.min(delay, 30_000));
    this.restartTimer.unref?.();
  }

  private async waitHealthy(): Promise<void> {
    const f = this.opts.fetchImpl ?? fetch;
    const deadline = Date.now() + (this.opts.healthTimeoutMs ?? 10 * 60_000);
    const child = this.child;
    while (Date.now() < deadline) {
      if (!this.child || this.child !== child) throw new Error(this.lastError ?? 'The local model server stopped while it started.');
      try {
        const res = await f(`http://127.0.0.1:${this.port}/health`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) {
          this.set('ready');
          return;
        }
        if (res.status === 503) this.set('loading');
      } catch {
        /* not listening yet */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    this.lastError = 'The model did not finish loading in time.';
    await this.stop();
    throw new Error(this.lastError);
  }

  /**
   * Stop it and wait until it has gone, so its files can be replaced.
   * Asked first (SIGTERM; on Windows, TerminateProcess is all there is), killed after 5s.
   */
  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    if (child) {
      this.note('stopping');
      child.kill('SIGTERM');
      const killed = setTimeout(() => child.kill('SIGKILL'), 5000);
      await this.exited;
      clearTimeout(killed);
    }
    rmSync(this.opts.pidFile, { force: true });
    this.set('stopped');
    await new Promise<void>((resolve) => (this.log ? this.log.end(() => resolve()) : resolve()));
    this.log = null;
  }
}
