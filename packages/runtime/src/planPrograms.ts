/**
 * Asking a company's own program about the plan it is logged in to, and
 * having it do its own login.
 *
 * WHAT THIS NEVER DOES. It never fills a login page in, never sees a
 * password, and never looks in another program's files for a token. Each
 * program is run as its maker published it and asked with the command or
 * method its maker documents:
 *
 *   Claude Code   `claude auth status --json`, `auth login`, `auth logout`
 *   Codex         its app server: `account/read`, `account/rateLimits/read`,
 *                 `model/list`, `account/login/start`, `account/logout`
 *   Copilot       `copilot login --device-code` (its status comes from its SDK, copilot.ts)
 *   Grok Build    `grok login --device-auth`, `grok logout`, and ACP for the rest
 *   Kimi Code     `kimi login`, and ACP for the rest
 *   any other     ACP: `initialize`, `authenticate`, `auth/status`, `logout`
 *
 * WHERE THE PAGE OPENS. Inside LobstackOS (Brandon, 2026-12-28), so what is
 * found out here is the page's address: Codex gives it, Copilot prints it, and
 * the others open it with a stand-in that hands it over (loginPage.ts). Only
 * the maker's own site is ever passed on. A program whose page can't be caught
 * opens the person's browser, as it always did.
 *
 * What a program doesn't say stays null. Nothing here is ever logged but
 * whether it worked.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import * as acp from '@agentclientprotocol/sdk';
import type { PlanFacts } from '@harness/core';

import { AgentProcess, agentEnv, agentSignInMethod, needsSignIn, useSavedLogin, withTimeout, type AcpAgentLaunch } from './acp.js';
import { commandFor } from './acpAgents.js';
import { isoOf, modelChoicesOf, type OfferedModel } from './acpPlans.js';
import { catchPage, isPageOf } from './loginPage.js';
import { inRoom } from './room.js';

export interface ProgramFacts extends PlanFacts {
  /** The models it lists for this account. Null when it wouldn't say. */
  models: OfferedModel[] | null;
}

/** What the person has to do on the company's page. Null url: the program opened the page itself. */
export interface LoginStep {
  url: string | null;
  code: string | null;
  /** The page ends with a code the person brings back (`LoginFrom.code`). */
  paste?: true;
  /** What was wrong with the code they brought: it is asked for again. */
  note?: string;
}

/** Where the person logs in from. */
export interface LoginFrom {
  /**
   * Another computer than the one this runs on: a cloud computer opened in a
   * browser, or a phone. A page that ends by going back to "this computer"
   * would go to theirs, so each program is asked for its way without that: a
   * code to type on the page, or one to bring back from it.
   */
  away: boolean;
  /** What the person brings back. Asked again after a code that wasn't whole. */
  code: () => Promise<string>;
}

export interface PlanProgram {
  facts(): Promise<ProgramFacts>;
  /** Resolves once the program says it is logged in; rejects with why not. Aborting stops it. */
  login(onStep: (step: LoginStep) => void, signal: AbortSignal, from?: LoginFrom): Promise<void>;
  /** Log the program itself out. */
  logout(): Promise<void>;
}

const LOGIN_MS = 15 * 60_000;
const ASK_MS = 30_000;
/** Starting it as an agent. The first time, some unpack themselves (Grok) or are read through by Windows' own scanner: 30 seconds wasn't enough on a real one (2026-12-29). */
const START_MS = 150_000;
/** A program that is going to open its page has by now. Claude Code takes a second or two. */
const PAGE_MS = 25_000;
const CLAUDE_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com'] as const;
/** Moonshot's two homes for the same account page. */
const KIMI_HOSTS = ['kimi.ai', 'kimi.com'] as const;
const OUT: ProgramFacts = { loggedIn: false, account: null, planName: null, used: null, out: false, models: null };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

interface Ran {
  code: number | null;
  out: string;
}

/** Run the program once and read what it prints. */
function run(launch: AcpAgentLaunch, args: readonly string[], env: Record<string, string>, opts: { ms: number; signal?: AbortSignal; onOut?: (all: string, type: (line: string) => void) => void }): Promise<Ran> {
  const command = launch.program ?? launch.command;
  return new Promise((resolve, reject) => {
    const cmd = commandFor(command, [...(launch.programArgs ?? []), ...args]);
    const start = inRoom(cmd.command, cmd.args);
    const child = spawn(start.file, start.args, {
      env,
      cwd: tmpdir(),
      /* Left open and empty: a program that also takes a pasted code waits on it instead of giving up. */
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      /* A group of its own, so ending it ends what it started too: Grok and Copilot run behind a launcher. */
      detached: process.platform !== 'win32',
      ...(cmd.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    let out = '';
    /* On Windows the program can be behind cmd.exe: ending that alone would leave it waiting for the log in. */
    const stop = (): void => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      else if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          child.kill();
        }
      }
    };
    const timer = setTimeout(stop, opts.ms);
    opts.signal?.addEventListener('abort', stop, { once: true });
    const add = (d: Buffer): void => {
      /* Colors out: they sit against the words. */
      out = (out + d.toString('utf8')).replace(/\u001b\[[0-9;]*m/g, '').slice(-64_000);
      opts.onOut?.(out, (line) => void child.stdin.write(`${line}\n`));
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.stdin.on('error', () => undefined);
    const done = (): void => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', stop);
    };
    child.on('error', (err) => {
      done();
      reject(err);
    });
    child.on('close', (code) => {
      done();
      resolve({ code, out });
    });
    if (opts.signal?.aborted) stop();
  });
}

/** The last line of what a program said, for a person. Never a web address: those carry one-time secrets. */
function lastWords(out: string): string {
  const lines = out.split('\n').map((l) => l.trim()).filter((l) => l && !/https?:\/\//.test(l) && !/^paste code/i.test(l));
  return (lines[lines.length - 1] ?? '').slice(0, 200);
}

/** What a program needs to find the person's browser on a Linux desktop. None of it is a secret. */
const SCREEN_VARS = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_CURRENT_DESKTOP', 'BROWSER'];

function withScreen(env: Record<string, string>, from: NodeJS.ProcessEnv): Record<string, string> {
  return { ...env, ...Object.fromEntries(SCREEN_VARS.flatMap((k) => (from[k] ? [[k, from[k]]] : []))) };
}

export interface ProgramOptions {
  /** Found again on every use: it may have been installed since. Null when it isn't here. */
  launch: () => Promise<AcpAgentLaunch | null>;
  env: NodeJS.ProcessEnv;
  workDir?: string;
  /** How long a program has to open its page. */
  pageMs?: number;
  clientName?: string;
  clientVersion?: string;
}

abstract class Program implements PlanProgram {
  constructor(protected readonly opts: ProgramOptions) {}

  /**
   * Log in, with the page caught so it can be shown in Lobstack. If none
   * comes, the program is stopped and run once more the way it was, with the
   * person's own browser: a login is never left waiting on a page nobody has.
   */
  protected async shown(hosts: readonly string[], onStep: (step: LoginStep) => void, signal: AbortSignal, login: (extra: Record<string, string>, signal: AbortSignal) => Promise<void>): Promise<void> {
    onStep({ url: null, code: null });
    const c = catchPage(this.opts.env, this.opts.workDir);
    if (c) {
      const first = new AbortController();
      const stop = (): void => first.abort();
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      try {
        const done = login(c.env, first.signal);
        done.catch(() => undefined);
        const url = await Promise.race([c.page(this.opts.pageMs ?? PAGE_MS, first.signal), done.then(() => null)]);
        if (url && isPageOf(url, hosts)) onStep({ url, code: null });
        else if (!signal.aborted) stop();
        await done;
        if (signal.aborted || !first.signal.aborted) return;
      } finally {
        signal.removeEventListener('abort', stop);
        c.end();
      }
    }
    await login({}, signal);
  }

  protected async here(): Promise<{ launch: AcpAgentLaunch; env: Record<string, string> }> {
    const launch = await this.opts.launch();
    if (!launch || launch.installed === false) throw new Error('Its program isn’t on this computer yet.');
    if (launch.verify) {
      const wrong = await launch.verify();
      if (wrong) throw new Error(wrong);
    }
    return { launch, env: agentEnv(this.opts.env, launch.env, launch.envKeys ?? []) };
  }

  /**
   * Start it as an ACP agent in an empty folder of ours, ask, and stop it.
   * With `session`, one is opened to read the models it offers and thrown
   * away: no prompt is sent, so nothing is spent.
   */
  protected async ask<T>(fn: (agent: acp.ClientConnection['agent'], init: acp.InitializeResponse, dir: string) => Promise<T>, ms = START_MS, signal?: AbortSignal, extra: Record<string, string> = {}): Promise<T> {
    const { launch, env } = await this.here();
    if (launch.prepare) await launch.prepare();
    const base = this.opts.workDir ?? tmpdir();
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, 'lobstack-plan-'));
    const proc = new AgentProcess(launch, dir, { ...withScreen(env, this.opts.env), ...extra });
    const conn = acp.client({ name: this.opts.clientName ?? 'lobstack' }).connect(proc.stream());
    const stop = (): void => void proc.kill();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const work = (async () => {
        const init = await conn.agent.request('initialize', {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: this.opts.clientName ?? 'lobstack', version: this.opts.clientVersion ?? '0' },
        });
        return fn(conn.agent, init, dir);
      })();
      work.catch(() => undefined);
      return await withTimeout(Promise.race([work, proc.exit.then(() => Promise.reject(new Error('It stopped before it answered.')))]), ms, launch.name.replace(/ \(your login\)$/, ''));
    } finally {
      signal?.removeEventListener('abort', stop);
      try {
        conn.close();
      } catch {
        /* already closed */
      }
      await proc.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  protected models(): Promise<OfferedModel[] | null> {
    return this.ask(async (agent, _init, cwd) => {
      return modelChoicesOf(await agent.request('session/new', { cwd, mcpServers: [] }))?.models ?? null;
    }).catch(() => null);
  }

  abstract facts(): Promise<ProgramFacts>;
  abstract login(onStep: (step: LoginStep) => void, signal: AbortSignal): Promise<void>;
  abstract logout(): Promise<void>;
}

const words = (s: string): string => s.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** "max" with the tier "default_claude_max_5x" is "Max 5×". */
export function claudePlanName(type: string | null, tier: string | null): string | null {
  if (!type) return null;
  const name = words(type.replace(/^claude[ _-]/i, ''));
  const times = /(\d+)x\b/i.exec(tier ?? '')?.[1];
  return times && /^max$/i.test(name) ? `${name} ${times}×` : name;
}

/** Claude Code, exactly as Anthropic publishes it. */
export class ClaudeProgram extends Program {
  async facts(): Promise<ProgramFacts> {
    const { launch, env } = await this.here();
    const { out } = await run(launch, ['--cli', 'auth', 'status', '--json'], env, { ms: ASK_MS });
    let said: Record<string, unknown> = {};
    try {
      said = obj(JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)));
    } catch {
      throw new Error('Claude Code didn’t say whether it is logged in.');
    }
    if (said['loggedIn'] !== true) return OUT;
    /* Logged in with a key or the Console, Claude Code bills by use: not a plan, and never shown as one. */
    const byUse = Boolean(str(said['apiKeySource'])) || /console|api/i.test(str(said['authMethod']) ?? '');
    const plan = byUse ? 'Pay per use' : claudePlanName(str(said['subscriptionType']), str(said['planTier']));
    return { ...OUT, loggedIn: true, account: str(said['email']) ?? str(said['orgName']), planName: plan, models: await this.models() };
  }

  async login(onStep: (step: LoginStep) => void, signal: AbortSignal, from?: LoginFrom): Promise<void> {
    const { launch, env } = await this.here();
    if (from?.away) return this.byCode(launch, env, onStep, signal, from);
    /* The page it opens comes back to it by itself. The address it prints is for bringing back a code, asked for only from another computer. */
    await this.shown(CLAUDE_HOSTS, onStep, signal, async (extra, stop) => {
      const r = await run(launch, ['--cli', 'auth', 'login', '--claudeai'], { ...withScreen(env, this.opts.env), ...extra }, { ms: LOGIN_MS, signal: stop });
      if (stop.aborted) return;
      if (r.code !== 0) throw new Error(lastWords(r.out) || 'The login didn’t finish.');
    });
  }

  /** The other way it offers: its page shows a code, and it waits for that on its input. */
  private async byCode(launch: AcpAgentLaunch, env: Record<string, string>, onStep: (step: LoginStep) => void, signal: AbortSignal, from: LoginFrom): Promise<void> {
    onStep({ url: null, code: null });
    /* The page it would open by itself is for this computer: it goes nowhere. */
    const c = catchPage(this.opts.env, this.opts.workDir);
    let read = 0;
    let page: string | null = null;
    try {
      const r = await run(launch, ['--cli', 'auth', 'login', '--claudeai'], { ...env, ...(c?.env ?? {}) }, {
        ms: LOGIN_MS,
        signal,
        onOut: (all, type) => {
          const url = /https:\/\/[^\s"']+\/oauth\/authorize\?[^\s"']+(?=\s)/.exec(all)?.[0];
          if (!url || !isPageOf(url, CLAUDE_HOSTS)) return;
          /* It asks once, and again after a code that isn't whole: that one it doesn't stop for. */
          const again = page !== null;
          if (!(again ? /full code|paste code/i : /paste code/i).test(all.slice(read))) return;
          read = all.length;
          page = url;
          onStep({ url, code: null, paste: true, ...(again ? { note: 'That isn’t the whole code. Copy all of it, with the # in the middle' } : {}) });
          void from.code().then((code) => !signal.aborted && type(code.replace(/\s+/g, '')), () => undefined);
        },
      });
      if (signal.aborted) return;
      if (r.code !== 0) throw new Error(/code (?:wasn.t|was not) accepted/i.test(r.out) ? 'Claude didn’t accept that code. Start again, and copy all of it.' : lastWords(r.out) || 'The login didn’t finish.');
    } finally {
      c?.end();
    }
  }

  async logout(): Promise<void> {
    const { launch, env } = await this.here();
    await run(launch, ['--cli', 'auth', 'logout'], env, { ms: ASK_MS });
  }
}

/** Codex's app server: JSON-RPC, one message a line, without the `jsonrpc` field. */
class AppServer {
  private id = 0;
  private buffer = '';
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly notes = new Set<(method: string, params: Record<string, unknown>) => void>();
  private readonly child;

  constructor(launch: AcpAgentLaunch, env: Record<string, string>) {
    /* Beside the adapter, in the same pinned install: @openai/codex, run with our Node. */
    const adapter = launch.programArgs?.[0] ?? '';
    const cli = join(dirname(adapter), '..', '..', '..', '@openai', 'codex', 'bin', 'codex.js');
    const start = inRoom(launch.command, [cli, 'app-server']);
    this.child = spawn(start.file, start.args, { env, cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child.stdin.on('error', () => undefined);
    this.child.stdout.on('data', (d: Buffer) => this.read(d.toString('utf8')));
    this.child.on('error', () => this.end());
    this.child.on('close', () => this.end());
  }

  private end(): void {
    for (const w of this.waiting.values()) w.reject(new Error('Codex stopped before it answered.'));
    this.waiting.clear();
    for (const n of this.notes) n('closed', {});
  }

  private read(text: string): void {
    this.buffer += text;
    for (let at = this.buffer.indexOf('\n'); at >= 0; at = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (!line) continue;
      let m: Record<string, unknown>;
      try {
        m = obj(JSON.parse(line));
      } catch {
        continue;
      }
      const id = m['id'];
      if (typeof m['method'] === 'string') {
        for (const n of this.notes) n(m['method'], obj(m['params']));
      } else if (typeof id === 'number') {
        const w = this.waiting.get(id);
        this.waiting.delete(id);
        if (m['error']) w?.reject(new Error(str(obj(m['error'])['message']) ?? 'Codex refused.'));
        else w?.resolve(m['result']);
      }
    }
  }

  onNote(fn: (method: string, params: Record<string, unknown>) => void): void {
    this.notes.add(fn);
  }

  request(method: string, params?: unknown): Promise<Record<string, unknown>> {
    const id = this.id++;
    const answer = new Promise<unknown>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    this.child.stdin.write(`${JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) })}\n`);
    return withTimeout(answer, ASK_MS, 'Codex').then(obj);
  }

  async open(name: string, version: string): Promise<void> {
    await this.request('initialize', { clientInfo: { name, title: 'Lobstack', version } });
    this.child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
  }

  close(): void {
    this.child.kill();
  }
}

/** The tightest of Codex's windows: the one that stops work first. */
export function codexUse(limits: unknown): Pick<PlanFacts, 'used' | 'out'> {
  const l = obj(limits);
  const windows = [l['primary'], l['secondary']].map(obj).filter((w) => typeof w['usedPercent'] === 'number');
  if (!windows.length) return { used: null, out: false };
  const w = windows.reduce((a, b) => ((b['usedPercent'] as number) > (a['usedPercent'] as number) ? b : a));
  const share = Math.min(1, Math.max(0, (w['usedPercent'] as number) / 100));
  return { used: { share, resetsAt: isoOf(w['resetsAt']) }, out: share >= 1 };
}

export class CodexProgram extends Program {
  private async server<T>(fn: (s: AppServer) => Promise<T>): Promise<T> {
    const { launch, env } = await this.here();
    const s = new AppServer(launch, env);
    try {
      await s.open(this.opts.clientName ?? 'lobstack', this.opts.clientVersion ?? '0');
      return await fn(s);
    } finally {
      s.close();
    }
  }

  facts(): Promise<ProgramFacts> {
    return this.server(async (s) => {
      const account = obj((await s.request('account/read', {}))['account']);
      if (!account['type']) return OUT;
      const [limits, list] = await Promise.all([
        s.request('account/rateLimits/read').catch(() => ({}) as Record<string, unknown>),
        s.request('model/list', {}).catch(() => ({}) as Record<string, unknown>),
      ]);
      const rows = Array.isArray(list['data']) ? list['data'].map(obj) : [];
      const type = str(account['planType']);
      return {
        loggedIn: true,
        account: str(account['email']),
        planName: type && type !== 'unknown' ? words(type) : null,
        ...codexUse(limits['rateLimits']),
        models: rows.length
          ? rows.filter((m) => m['hidden'] !== true && str(m['id'])).map((m) => ({ value: str(m['id'])!, name: str(m['displayName']) ?? str(m['id'])!, description: str(m['description']) }))
          : null,
      };
    });
  }

  login(onStep: (step: LoginStep) => void, signal: AbortSignal, from?: LoginFrom): Promise<void> {
    return this.server(async (s) => {
      let finish: (err: Error | null) => void = () => undefined;
      const done = new Promise<void>((resolve, reject) => {
        finish = (err) => (err ? reject(err) : resolve());
      });
      done.catch(() => undefined);
      s.onNote((method, params) => {
        if (method === 'account/login/completed') finish(params['success'] === true ? null : new Error(str(params['error']) ?? 'The login didn’t finish.'));
        if (method === 'closed') finish(new Error('Codex stopped before the login finished.'));
      });
      const started = await s.request('account/login/start', { type: from?.away ? 'chatgptDeviceCode' : 'chatgpt' });
      /* Not `str`: an address is longer than it keeps. */
      const url = String((from?.away ? started['verificationUrl'] : started['authUrl']) ?? '');
      const code = from?.away ? str(started['userCode']) : null;
      if (!url.startsWith('https://auth.openai.com/') || (from?.away && !code)) throw new Error('Codex gave no page to log in on.');
      onStep({ url, code });
      const cancel = (): void => {
        void s.request('account/login/cancel', { loginId: started['loginId'] }).catch(() => undefined).then(() => finish(null));
      };
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      await withTimeout(done, LOGIN_MS, 'Logging in to ChatGPT');
    });
  }

  logout(): Promise<void> {
    return this.server(async (s) => void (await s.request('account/logout')));
  }
}

/** Copilot's own login. What plan it is and how much is left comes from its SDK (copilot.ts `plan`). */
/** Copilot's own .exe. What npm installs is a script that finds it and starts it, so it can't be started from one that may not start others. */
export function copilotExe(launch: Pick<AcpAgentLaunch, 'program' | 'command' | 'programArgs'>, arch: string = process.arch): string | null {
  const its = launch.program ?? launch.command;
  if (/[\\/]copilot\.exe$/i.test(its)) return its;
  const script = launch.programArgs?.[0];
  if (!script || !/[\\/]npm-loader\.js$/.test(script)) return null;
  const pkg = join('@github', `copilot-win32-${arch}`, 'copilot.exe');
  return [join(dirname(script), '..', '..', pkg), join(dirname(script), 'node_modules', pkg)].find((p) => existsSync(p)) ?? null;
}

export class CopilotProgram extends Program {
  facts(): Promise<ProgramFacts> {
    return Promise.reject(new Error('Copilot is asked through its engine.'));
  }

  async login(onStep: (step: LoginStep) => void, signal: AbortSignal): Promise<void> {
    const { launch, env } = await this.here();
    onStep({ url: null, code: null });
    let told = false;
    const log = (it: AcpAgentLaunch, more: Record<string, string> = {}): Promise<Ran> => run(it, ['login', '--device-code'], { ...withScreen(env, this.opts.env), ...more }, {
      ms: LOGIN_MS,
      signal,
      /* It prints GitHub's page and a code to type there. */
      onOut: (all) => {
        const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(all)?.[1];
        const url = /https:\/\/[^\s"']+\/login\/device\b/.exec(all)?.[0];
        if (told || !code || !url || !isPageOf(url, ['github.com', 'ghe.com'])) return;
        told = true;
        onStep({ url, code });
      },
    });
    const plain = { ...launch, programArgs: launch.program ? [] : (launch.programArgs ?? []) };
    /* On Windows it opens the person's browser too, whatever it is told, so Lobstack's own .exe runs it in a way that can't (stand_in.rs `alone`). */
    const helper = this.opts.env['HARNESS_PAGE_CATCHER'];
    const its = helper ? copilotExe(launch) : null;
    let r = helper && its ? await log({ ...plain, program: helper, programArgs: [] }, { LOBSTACK_RUN_ALONE: its }) : await log(plain);
    /* A computer that won't do that: a second browser is better than no log in. */
    if (its && r.code !== 0 && !told && !signal.aborted) r = await log(plain);
    if (signal.aborted) return;
    if (r.code !== 0) throw new Error(lastWords(r.out) || 'The login didn’t finish.');
  }

  /** Its login is shared with every tool that uses Copilot here, so Lobstack only stops using it. */
  async logout(): Promise<void> {}
}

/** Any program that logs in through ACP itself (Mistral Vibe). */
export class AcpProgram extends Program {
  constructor(
    opts: ProgramOptions,
    /** Its maker's own sites: the only ones shown as its login page. */
    private readonly hosts: readonly string[],
  ) {
    super(opts);
  }

  facts(): Promise<ProgramFacts> {
    return this.ask(async (agent, _init, cwd) => {
      try {
        return { ...OUT, loggedIn: true, models: modelChoicesOf(await agent.request('session/new', { cwd, mcpServers: [] }))?.models ?? null };
      } catch (err) {
        if (needsSignIn(err)) return OUT;
        throw err;
      }
    });
  }

  async login(onStep: (step: LoginStep) => void, signal: AbortSignal): Promise<void> {
    await this.shown(this.hosts, onStep, signal, (extra, stop) =>
      this.ask(
        async (agent, init) => {
          const way = agentSignInMethod(init.authMethods ?? []);
          if (!way) throw new Error('It has no login of its own that another app can start.');
          await agent.request('authenticate', { methodId: way.id });
        },
        LOGIN_MS,
        stop,
        extra,
      ).catch((err: unknown) => {
        if (!stop.aborted) throw err;
      }),
    );
  }

  async logout(): Promise<void> {
    await this.ask(async (agent) => void (await agent.request('logout', {})));
  }
}

/**
 * Which of Moonshot's two log-in pages. Left to itself the program sometimes
 * takes the Chinese one, which wants a +86 phone number (a Windows computer in
 * the US, 2026-12-29).
 */
export const kimiRegion = (zone = Intl.DateTimeFormat().resolvedOptions().timeZone): 'mainland-cn' | 'global' => (/^(?:Asia\/(?:Shanghai|Urumqi|Chongqing|Chungking|Harbin|Kashgar)|PRC)$/.test(zone) ? 'mainland-cn' : 'global');

/** Kimi Code, Moonshot AI's own program, on a Kimi plan. What plan it is and how much is left, it doesn't say. */
export class KimiProgram extends AcpProgram {
  constructor(opts: ProgramOptions) {
    super(opts, KIMI_HOSTS);
  }

  override async login(onStep: (step: LoginStep) => void, signal: AbortSignal): Promise<void> {
    const { launch, env } = await this.here();
    onStep({ url: null, code: null });
    /*
     * It prints its page and its code, and opens the person's browser as well.
     * It looks for the program that does that on PATH alone (2.11.1
     * `resolveCommandPath`), and logging in needs nothing else there. The
     * person's own copy may need PATH to start at all, so that one keeps it.
     */
    const own = { ...withScreen(env, this.opts.env) };
    if (launch.install) for (const k of Object.keys(own)) if (k.toUpperCase() === 'PATH') own[k] = '';
    let told = false;
    /* The older program somebody may have doesn't know the word. */
    const r = await run(launch, ['login', ...(launch.install ? ['--region', kimiRegion()] : [])], own, {
      ms: LOGIN_MS,
      signal,
      onOut: (all) => {
        const url = /https:\/\/[^\s"']+\/authorize_device[^\s"']*(?=\s)/.exec(all)?.[0];
        const code = /enter code: ([A-Z0-9-]{4,16})(?=\s)/.exec(all)?.[1];
        if (told || !url || !code || !isPageOf(url, KIMI_HOSTS)) return;
        told = true;
        onStep({ url, code });
      },
    });
    if (signal.aborted) return;
    if (r.code !== 0) throw new Error(lastWords(r.out) || 'The login didn’t finish.');
  }
}

/** A field a program puts somewhere in its own notes about the account, wherever that is. */
function noted(v: unknown, key: string, depth = 0): string | null {
  if (!v || typeof v !== 'object' || depth > 4) return null;
  const o = v as Record<string, unknown>;
  return str(o[key]) ?? Object.values(o).reduce<string | null>((got, x) => got ?? noted(x, key, depth + 1), null);
}

/** Grok Build, xAI's own program, on a SuperGrok or X Premium+ plan. */
export class GrokProgram extends Program {
  facts(): Promise<ProgramFacts> {
    return this.ask(async (agent, init, cwd) => {
      const launch = (await this.here()).launch;
      if (!init.authMethods?.some((m) => m.id === launch.savedLogin)) return OUT;
      try {
        await useSavedLogin(agent, launch, init.authMethods, START_MS);
        const opened = await agent.request('session/new', { cwd, mcpServers: [] });
        const notes = { init: init._meta, opened: opened._meta };
        const tier = noted(notes, 'subscription_tier') ?? noted(notes, 'subscriptionTier');
        return { ...OUT, loggedIn: true, account: noted(notes, 'email'), planName: tier ? words(tier) : null, models: modelChoicesOf(opened)?.models ?? null };
      } catch (err) {
        if (needsSignIn(err)) return OUT;
        throw err;
      }
    });
  }

  async login(onStep: (step: LoginStep) => void, signal: AbortSignal): Promise<void> {
    const { launch, env } = await this.here();
    onStep({ url: null, code: null });
    /* It prints its page, with the code already in the address, and also tries to open it: here that goes nowhere. */
    const c = catchPage(this.opts.env, this.opts.workDir);
    let told = false;
    try {
      const r = await run(launch, ['login', '--device-auth'], { ...withScreen(env, this.opts.env), ...(c?.env ?? {}) }, {
        ms: LOGIN_MS,
        signal,
        onOut: (all) => {
          const url = /https:\/\/[^\s"']+\/device\?[^\s"']+(?=\s)/.exec(all)?.[0];
          if (told || !url || !isPageOf(url, ['x.ai', 'grok.com'])) return;
          const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b(?=\s)/.exec(all.slice(all.indexOf(url) + url.length))?.[1];
          if (!code) return;
          told = true;
          onStep({ url, code });
        },
      });
      if (signal.aborted) return;
      if (r.code !== 0) throw new Error(lastWords(r.out) || 'The login didn’t finish.');
    } finally {
      c?.end();
    }
  }

  async logout(): Promise<void> {
    const { launch, env } = await this.here();
    await run(launch, ['logout'], env, { ms: ASK_MS });
  }
}
