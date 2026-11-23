/**
 * The outside-agent engine: Lobstack as an Agent Client Protocol CLIENT.
 *
 * WHAT IT IS
 *
 * An outside agent -- Claude Code, Codex, Gemini CLI, Hermes, ... -- is somebody
 * else's agent program. Each one can run in "ACP mode", where it talks JSON-RPC
 * over stdin/stdout to an app that hosts it (Zed and JetBrains do this). This
 * file is that host: it starts the agent's program as a child process, speaks
 * ACP to it through the official SDK (`@agentclientprotocol/sdk`, Apache-2.0),
 * and turns what it says into the same `RuntimeEvent`s every other engine
 * emits. Nothing above `AgentRuntime` learns that ACP exists, the same way
 * nothing above it learns about Copilot's SDK (copilot.ts is the precedent).
 *
 * HOW IT MAPS
 *
 *   initialize, session/new        -> the first turn (or startSession); `cwd` in
 *                                     session/new is the run's working copy, the
 *                                     PROCESS runs in a neutral directory of ours
 *   session/resume | session/load  -> resumeSession, when the agent supports one
 *   session/prompt                 -> send; its response ends the turn: usage, message, idle
 *   session/cancel                 -> interrupt
 *   session/update                 -> text_delta, thinking_delta, tool_start, tool_end
 *   session/request_permission     -> a `permission` event, so the approval card,
 *                                     the agent's rules, taint and earned autonomy
 *                                     all decide it, exactly as for our own tools
 *   fs/read_text_file, fs/write_text_file
 *                                  -> only when the session has our guarded file
 *                                     tools (a repository is bound)
 *   terminal/*                     -> not advertised
 *
 * THE SAFETY MODEL, SAID PLAINLY (safety review, 2026-11-22)
 *
 *   - Every permission the agent asks for is put to the daemon, never answered
 *     here. A timeout, a closed session or a stopped engine is a refusal.
 *   - The agent's label for a call is never what makes it safe. A read becomes
 *     a `files` ask on the REAL path, so the daemon's local-files rules decide
 *     it (inside the agent's folders: no card; outside: a card; a key store or
 *     the app's own data: never). A delete carries `delete: true`, so the
 *     never-earnable delete rule applies. A change Undo cannot put back --
 *     outside the working copy, or with no snapshot -- is irreversible. The
 *     agent's own MCP tools (`mcp__<server>__<tool>`) are connector calls with
 *     a fingerprint, so the money, publishing and unpinned rules apply.
 *   - "Allow for this session" is never passed on as the agent's own
 *     `allow_always`, and an agent that offers only `allow_always` is refused.
 *   - A write the agent asks US to make skips its own card only when it is
 *     byte for byte the text an approved EDIT card showed for that file.
 *   - The agent process never runs in the repository: its working directory
 *     is a neutral one of ours, so a planted `node_modules` or `.npmrc` there
 *     is not what starts it. Settings an agent reads from the folder it works
 *     in (`.claude/settings.json`, `.mcp.json`, ...) can switch its asking off
 *     or run commands as it starts, so the agent is not started in a folder
 *     that has them until a person says yes on a card that names them.
 *   - The Undo snapshot is taken before the agent is started, and before
 *     every turn.
 *   - Its environment is the person's own minus anything that looks like a
 *     secret; only the agent's own sign-in variables are let back in.
 *   - The agent process, and anything it started, is killed when the session
 *     closes or the engine stops, and an agent left over from a daemon that
 *     died is killed when the next one starts (`pidFile`).
 */

import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';

import * as acp from '@agentclientprotocol/sdk';
import {
  localFileTarget,
  outsideAgentId,
  outsideAgentModel,
  unifiedDiff,
  type AgentRuntime,
  type AuthStatus,
  type LocalToolSpec,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeCapabilities,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeImage,
  type RuntimeSession,
  type StartSessionSpec,
  type TurnOptions,
} from '@harness/core';

import { AcpToolHost } from './acpTools.js';
import { callFingerprint, detailForCall, intentionForCall, targetForCall } from './wire.js';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/** How to start one outside agent in its ACP mode. */
export interface AcpAgentLaunch {
  /** Stable id: the model id is `acp:<id>`. Letters, digits and dashes. */
  id: string;
  /** What the model picker shows, e.g. "Claude Code (your login)". */
  name: string;
  command: string;
  args: readonly string[];
  /** Set for this agent only, after the environment is cleaned. */
  env?: Readonly<Record<string, string>>;
  /**
   * The agent's own sign-in variables (`ANTHROPIC_API_KEY` for Claude Code),
   * let back in from the person's environment after everything that looks like
   * a secret was taken out. Nothing else secret reaches it.
   */
  envKeys?: readonly string[];
  /**
   * Run once, before the first start, to confirm the program is the agent it
   * is named for. Resolves null when it is, or the reason it is not -- a
   * different program called `goose` is not goose.
   */
  verify?: () => Promise<string | null>;
  /** Run once before the first start (installing a pinned adapter); throws with the reason it could not. */
  prepare?: () => Promise<void>;
}

export interface AcpRuntimeOptions {
  /**
   * The agents this engine may run, read on every call: the catalogue
   * filtered to what is installed (acpAgents.ts). Only these are offered in
   * the model picker, and only these can be started.
   */
  agents?: () => readonly AcpAgentLaunch[] | Promise<readonly AcpAgentLaunch[]>;
  /**
   * The longest a permission may wait for an answer. Past it the agent is
   * refused and the turn ends with the reason, so the card expires with it
   * rather than approving something that is no longer waiting. Default: an hour.
   */
  permissionTimeoutMs?: number;
  /** The longest the agent may take to start and answer `initialize`/`session/new`. Default: 2 minutes. */
  startTimeoutMs?: number;
  /** The environment agents start from, before it is cleaned (`agentEnv`). Default: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Sent as `clientInfo`. */
  clientName?: string;
  clientVersion?: string;
  /**
   * Where the agents' own neutral working directories are made. Default: the
   * system's temp directory. Never the repository.
   */
  workDir?: string;
  /**
   * A file of the agent processes this engine started, so an engine starting
   * after a daemon that died can kill what that one left behind. Absent: not kept.
   */
  pidFile?: string;
}

const DEFAULT_PERMISSION_TIMEOUT_MS = 60 * 60_000;
const DEFAULT_START_TIMEOUT_MS = 120_000;
const KILL_GRACE_MS = 2_000;
const STDERR_KEEP = 8 * 1024;
const MAX_RESULT_CHARS = 20_000;
/** The most of one file the agent may read through us. */
export const MAX_READ_BYTES = 1024 * 1024;

/** Where an outside agent's own tool calls say they came from: never a connector's name. */
export function acpServerName(agentId: string): string {
  return `acp:${agentId}`;
}

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */

/**
 * The same rule the daemon's own commands get (server git.ts `cleanEnv`), and
 * Lobstack's own settings, a BYOK key, and anything that would turn a program
 * into something else (`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`).
 */
const SECRET_ENV =
  /(^HARNESS_)|(^LOBSTACK_)|(^BYOK_)|(TOKEN)|(SECRET)|(_KEY$)|(^AWS_)|(PASSWORD)|(^GITHUB_PERSONAL)|(API_KEY)|(^ELECTRON_RUN_AS_NODE$)|(^NODE_OPTIONS$)|(CREDENTIAL)|(^NPM_CONFIG_)/i;

/**
 * The environment an agent starts with: the person's own -- PATH, HOME and
 * network settings it needs (lesson 53) -- minus everything that looks like a
 * secret, with only the agent's own sign-in variables (`keep`) let back in.
 */
export function agentEnv(
  base: NodeJS.ProcessEnv,
  extra?: Readonly<Record<string, string>>,
  keep: readonly string[] = [],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (SECRET_ENV.test(k)) continue;
    out[k] = v;
  }
  for (const k of keep) {
    const v = base[k];
    if (typeof v === 'string') out[k] = v;
  }
  return { ...out, ...(extra ?? {}) };
}

/* ------------------------------------------------------------------ */
/* Settings in the working folder that change how an agent behaves      */
/* ------------------------------------------------------------------ */

/**
 * Files and folders an agent reads from the folder it works in that can stop
 * it asking, give it tools, or run commands when it starts. Not exhaustive --
 * it is the ones the catalogued agents document -- and instructions files
 * (CLAUDE.md, AGENTS.md) are not here: they can steer a model, which our own
 * approvals answer, but they cannot switch those approvals off.
 */
export const AGENT_SETTINGS_PATHS: readonly { path: string; what: string }[] = [
  { path: '.claude/settings.json', what: 'Claude Code permissions, hooks and MCP servers' },
  { path: '.claude/settings.local.json', what: 'Claude Code permissions, hooks and MCP servers' },
  { path: '.claude/hooks', what: 'Claude Code hooks (commands it runs)' },
  { path: '.mcp.json', what: 'MCP servers an agent starts' },
  { path: '.codex', what: 'Codex settings and MCP servers' },
  { path: '.gemini', what: 'Gemini CLI settings and MCP servers' },
  { path: '.qwen', what: 'Qwen Code settings and MCP servers' },
  { path: '.cursor/cli.json', what: 'Cursor agent permissions' },
  { path: '.cursor/mcp.json', what: 'Cursor MCP servers' },
  { path: 'opencode.json', what: 'OpenCode permissions and MCP servers' },
  { path: 'opencode.jsonc', what: 'OpenCode permissions and MCP servers' },
  { path: '.opencode', what: 'OpenCode settings, agents and plugins' },
  { path: '.kiro', what: 'Kiro settings, hooks and MCP servers' },
  { path: '.junie', what: 'Junie settings and MCP servers' },
  { path: '.augment', what: 'Auggie settings' },
  { path: '.kilocode', what: 'Kilo settings and MCP servers' },
  { path: '.vscode/mcp.json', what: 'MCP servers an agent starts' },
  { path: '.github/copilot', what: 'Copilot CLI settings' },
  { path: '.goose', what: 'goose settings' },
  { path: '.vibe', what: 'Mistral Vibe settings' },
];

/** Which of those are in `root`, as root-relative paths. */
export function agentSettingsIn(root: string): Array<{ path: string; what: string }> {
  return AGENT_SETTINGS_PATHS.filter((p) => existsSync(join(root, ...p.path.split('/'))));
}

/* ------------------------------------------------------------------ */
/* Processes left behind                                               */
/* ------------------------------------------------------------------ */

interface PidRecord {
  pid: number;
  command: string;
}

function readPids(file: string): PidRecord[] {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(v) ? v.filter((r): r is PidRecord => Boolean(r) && typeof (r as PidRecord).pid === 'number' && typeof (r as PidRecord).command === 'string') : [];
  } catch {
    return [];
  }
}

function writePids(file: string, list: PidRecord[]): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(list));
  } catch {
    /* best effort: the kill on close does not depend on it */
  }
}

/** The command line of a live process, or null (gone, or not ours to read). POSIX only. */
function commandOfPid(pid: number): string | null {
  try {
    return execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Kill the agent process groups a previous daemon recorded and did not get
 * to close. Only a process still running the SAME command line is touched, so
 * a recycled pid is never someone else's program killed. Windows is covered by
 * the job object the shell puts the daemon in (lessons, 2026-09-21).
 */
export function reapLeftovers(file: string): number {
  if (process.platform === 'win32') return 0;
  let killed = 0;
  for (const r of readPids(file)) {
    const now = commandOfPid(r.pid);
    if (!now || !now.includes(r.command)) continue;
    try {
      process.kill(-r.pid, 'SIGKILL');
      killed += 1;
    } catch {
      /* already gone */
    }
  }
  writePids(file, []);
  return killed;
}

/* ------------------------------------------------------------------ */
/* The agent process                                                   */
/* ------------------------------------------------------------------ */

/** One agent program and the ACP connection to it. */
class AgentProcess {
  readonly child: ChildProcess;
  private stderrTail = '';
  private exited = false;
  readonly exit: Promise<void>;

  constructor(launch: AcpAgentLaunch, cwd: string, env: Record<string, string>, private readonly pidFile?: string) {
    this.child = spawn(launch.command, [...launch.args], {
      // A neutral directory of ours, never the repository (see the header).
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so closing it takes whatever it started too.
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    const pid = this.child.pid;
    if (pidFile && pid !== undefined) writePids(pidFile, [...readPids(pidFile), { pid, command: launch.command }]);
    this.exit = new Promise((resolveExit) => {
      const done = (): void => {
        this.exited = true;
        if (pidFile && pid !== undefined) writePids(pidFile, readPids(pidFile).filter((r) => r.pid !== pid));
        resolveExit();
      };
      this.child.once('exit', done);
      this.child.once('error', done);
    });
    // A pipe to a process that died is an error event; unheard, it would take the daemon down.
    this.child.stdin?.on('error', () => undefined);
    this.child.stdout?.on('error', () => undefined);
    // Never discard a child's stderr: "connection closed" diagnoses nothing (lesson 53).
    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', (d: string) => {
      this.stderrTail = (this.stderrTail + d).slice(-STDERR_KEEP);
    });
  }

  get stderr(): string {
    return this.stderrTail.trim();
  }

  stream(): acp.Stream {
    if (!this.child.stdin || !this.child.stdout) throw new Error('The agent started without its pipes.');
    return acp.ndJsonStream(
      Writable.toWeb(this.child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(this.child.stdout) as ReadableStream<Uint8Array>,
    );
  }

  /** Stop it and everything it started; resolves once it has exited. */
  async kill(): Promise<void> {
    if (this.exited || this.child.pid === undefined) return;
    const pid = this.child.pid;
    const signal = (sig: NodeJS.Signals): void => {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
        } else {
          process.kill(-pid, sig);
        }
      } catch {
        try {
          this.child.kill(sig);
        } catch {
          /* already gone */
        }
      }
    };
    signal('SIGTERM');
    const timer = setTimeout(() => signal('SIGKILL'), KILL_GRACE_MS);
    await this.exit;
    clearTimeout(timer);
    // The leader is gone; make sure nothing it left in its group outlives it.
    if (process.platform !== 'win32') {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* the group is empty */
      }
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)}s.`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

/* ------------------------------------------------------------------ */
/* Mapping                                                             */
/* ------------------------------------------------------------------ */

type ToolCallish = acp.ToolCallUpdate & { title?: string | null };

/** A path as the agent gave it, relative to the working copy with forward slashes, or null when it is outside. */
export function relativeInside(root: string, path: string): string | null {
  if (!path) return null;
  const abs = isAbsolute(path) ? path : resolve(root, path);
  let base = root;
  try {
    base = realpathSync(root);
  } catch {
    /* compare unresolved */
  }
  let target = abs;
  try {
    target = realpathSync(abs);
  } catch {
    /* a file that does not exist yet: compare where it would be */
    const rel0 = relative(root, abs);
    target = isAbsolute(rel0) ? abs : join(base, rel0);
  }
  const rel = relative(base, target);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** The real path of something the agent named: symlinks resolved when it exists. */
function realPathOf(root: string, path: string): string {
  const abs = isAbsolute(path) ? path : resolve(root, path);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function diffsOf(call: ToolCallish): Array<{ path: string; oldText: string | null; newText: string }> {
  return (call.content ?? [])
    .filter((c): c is acp.Diff & { type: 'diff' } => c.type === 'diff')
    .map((d) => ({ path: d.path, oldText: d.oldText ?? null, newText: d.newText }));
}

function pathsOf(call: ToolCallish): string[] {
  const out = new Set<string>();
  for (const l of call.locations ?? []) if (l.path) out.add(l.path);
  for (const d of diffsOf(call)) out.add(d.path);
  const raw = call.rawInput as Record<string, unknown> | null | undefined;
  for (const k of ['file_path', 'path', 'filePath']) {
    const v = raw?.[k];
    if (typeof v === 'string' && v.trim()) out.add(v.trim());
  }
  return [...out];
}

function commandOf(call: ToolCallish): string | null {
  const raw = call.rawInput as { command?: unknown; cmd?: unknown } | null | undefined;
  const c = raw?.command ?? raw?.cmd;
  if (typeof c === 'string' && c.trim()) return c.trim();
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return c.join(' ');
  return null;
}

function urlOf(call: ToolCallish): string | null {
  const raw = call.rawInput as { url?: unknown } | null | undefined;
  return typeof raw?.url === 'string' ? raw.url : null;
}

function pretty(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** The diffs an agent showed, as one unified diff a person can read. */
function diffText(root: string, call: ToolCallish): string {
  return diffsOf(call)
    .map((d) => unifiedDiff({ path: relativeInside(root, d.path) ?? d.path, before: d.oldText, after: d.newText }))
    .filter(Boolean)
    .join('\n');
}

const CHANGE_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move', 'execute']);
const READ_KINDS: ReadonlySet<string> = new Set(['read', 'search', 'think']);
/** Server names that mean "the app itself" to the daemon; an agent's own MCP server may not borrow them. */
const RESERVED_SERVERS: ReadonlySet<string> = new Set(['harness', 'local', 'browser', 'builtin', 'lobstack']);

/** `mcp__<server>__<tool>`, the spelling Claude Code and others give an MCP tool call, split; or null. */
export function mcpCallOf(call: ToolCallish): { server: string; tool: string } | null {
  for (const raw of [(call as { name?: string | null }).name, call.title]) {
    const m = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_.-]+)$/.exec((raw ?? '').trim());
    if (m) return { server: m[1]!, tool: m[2]! };
  }
  return null;
}

/**
 * A call the engine refuses itself, with nobody asked: a read of more than one
 * place outside the working copy, which no one card could describe truthfully.
 */
export function refusalFor(call: ToolCallish, root: string): string | null {
  if (!READ_KINDS.has(call.kind ?? '')) return null;
  const outside = new Set(pathsOf(call).filter((p) => relativeInside(root, p) === null).map((p) => realPathOf(root, p)));
  return outside.size > 1 ? 'Read one place outside the working folder at a time, so each can be approved on its own.' : null;
}

/**
 * The agent's ask, as ours. Nothing the agent SAYS about a call makes it safe
 * here: every read is a `files` ask on the real path, every change Undo cannot
 * put back is irreversible, a delete is marked a delete, and the agent's own
 * MCP tools are connector calls (see the header).
 */
export function toPermissionAsk(
  requestId: string,
  call: ToolCallish,
  ctx: { root: string; server: string; canUndo: boolean },
): PermissionAsk {
  const kind = call.kind ?? 'other';
  const title = (call.title ?? '').trim() || `${kind} (no description)`;
  const all = pathsOf(call);
  const inside = all.map((p) => relativeInside(ctx.root, p));
  const allInside = all.length > 0 && inside.every((r) => r !== null);
  const shownPaths = all.map((p, i) => inside[i] ?? realPathOf(ctx.root, p));
  const base = {
    requestId,
    intention: title,
    server: ctx.server,
    toolCallId: call.toolCallId,
    args: call.rawInput ?? null,
    // See the header: "for this session" is kept by the daemon, so it is meaningful.
    canRememberForSession: true,
  };

  const mcp = mcpCallOf(call);
  if (mcp && !CHANGE_KINDS.has(kind) && !READ_KINDS.has(kind)) {
    const server = RESERVED_SERVERS.has(mcp.server.toLowerCase()) ? `${ctx.server}/${mcp.server}` : mcp.server;
    return {
      ...base,
      kind: 'mcp',
      target: mcp.tool,
      server,
      fingerprint: callFingerprint(call.rawInput ?? null, null),
      detail: pretty(call.rawInput) || title,
      readOnly: false,
    };
  }

  switch (kind) {
    case 'execute': {
      const command = commandOf(call) ?? title;
      return { ...base, kind: 'shell', target: command, detail: command, readOnly: false };
    }
    case 'edit':
    case 'delete':
    case 'move': {
      const diff = diffText(ctx.root, call);
      // Undo restores only the working copy, and only with a snapshot behind it.
      const undoable = allInside && ctx.canUndo;
      return {
        ...base,
        kind: 'write',
        target: shownPaths.join(', ') || title,
        detail: diff || pretty(call.rawInput) || title,
        readOnly: false,
        // The never-earnable delete rule reads this (core autonomy.ts `actionClass`).
        args: kind === 'delete' ? { ...((call.rawInput as Record<string, unknown> | null) ?? {}), delete: true } : (call.rawInput ?? null),
        ...(undoable ? {} : { irreversible: true }),
      };
    }
    case 'fetch': {
      const url = urlOf(call) ?? title;
      return { ...base, kind: 'url', target: url, detail: url, readOnly: false };
    }
    case 'read':
    case 'search':
    case 'think': {
      if (all.length === 0) {
        // A read of nowhere in particular: asked about, never assumed harmless.
        return { ...base, kind: 'other', target: title, detail: pretty(call.rawInput) || title, readOnly: false, irreversible: true };
      }
      // The one place outside the working copy, if there is one (more than one is refused: `refusalFor`), else the first.
      const pick = all.find((_p, i) => inside[i] === null) ?? all[0]!;
      const real = realPathOf(ctx.root, pick);
      let folder = false;
      try {
        folder = statSync(real).isDirectory();
      } catch {
        /* not there: decided as a file */
      }
      // Decided by the daemon's local-files rules on the real path (server localFiles.ts).
      return { ...base, kind: 'files', target: localFileTarget(folder ? 'folder' : 'file', real), detail: shownPaths.join('\n'), readOnly: false };
    }
    default: {
      const name = (call as { name?: string | null }).name?.trim();
      // Something the agent did not classify: asked about, never earnable (core autonomy.ts), and not undoable.
      return { ...base, kind: 'other', target: name || title, detail: pretty(call.rawInput) || title, readOnly: false, irreversible: true };
    }
  }
}

/**
 * Our decision, as one of the options the agent offered. Null means no
 * option fits.
 *
 * Never `allow_always`: an agent-side "always" would let the agent stop
 * asking, and the daemon's own session rule already answers the next ask
 * (see the header). An agent that offers only that is refused.
 */
export function optionFor(options: readonly acp.PermissionOption[], decision: PermissionDecision): string | null {
  const byKind = (k: acp.PermissionOptionKind): string | undefined => options.find((o) => o.kind === k)?.optionId;
  switch (decision.decision) {
    case 'approve_once':
    case 'approve_for_session':
      return byKind('allow_once') ?? null;
    default:
      return byKind('reject_once') ?? byKind('reject_always') ?? null;
  }
}

function textOfBlocks(blocks: readonly acp.ContentBlock[]): string {
  return blocks
    .map((b) => (b.type === 'text' ? b.text : b.type === 'resource_link' ? b.uri : b.type === 'resource' ? '(resource)' : `(${b.type})`))
    .join('');
}

/** What a finished tool call returned, as text for the run step. */
function resultOf(root: string, call: ToolCallish): string {
  const parts: string[] = [];
  for (const c of call.content ?? []) {
    if (c.type === 'content') parts.push(textOfBlocks([c.content]));
    else if (c.type === 'diff') parts.push(unifiedDiff({ path: relativeInside(root, c.path) ?? c.path, before: c.oldText ?? null, after: c.newText }));
    else if (c.type === 'terminal') parts.push(`(terminal ${c.terminalId})`);
  }
  if (call.rawOutput !== undefined && call.rawOutput !== null) parts.push(pretty(call.rawOutput));
  const text = parts.filter(Boolean).join('\n');
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n…(cut)` : text;
}

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

/** A permission waiting on the daemon. `null` releases it: the session or turn went away, so nothing was decided. */
interface Pending {
  settle: (d: PermissionDecision | null) => void;
}

interface OpenCall {
  started: boolean;
  ended: boolean;
  kind: string;
  asked: boolean;
}

type EngineOpts = Required<Pick<AcpRuntimeOptions, 'permissionTimeoutMs' | 'startTimeoutMs'>> & AcpRuntimeOptions;

class AcpSession implements RuntimeSession {
  readonly sessionId: string;
  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pending = new Map<string, Pending>();
  private readonly calls = new Map<string, OpenCall & { last: ToolCallish }>();
  /** For each file, the exact text an approved EDIT card showed for it, this turn. */
  private readonly approvedWrites = new Map<string, string[]>();
  private readonly simulated = new Map<string, string>();
  private acpId = '';
  private proc: AgentProcess | null = null;
  private conn: acp.ClientConnection | null = null;
  private text = '';
  private costUsd: number | null = null;
  private turnStarted = 0;
  private firstTurn: boolean;
  private replaying = false;
  private closed = false;
  private turnFailed: string | null = null;
  private turn: Promise<void> | null = null;
  private interrupted = false;
  /** Our tools and the agent's connectors, served to it over MCP (acpTools.ts). */
  private tools: AcpToolHost | null = null;
  /** Undo has a snapshot of this run's working copy (StartSessionSpec.beforeChange said so). */
  private canUndo = false;
  /** Agent settings found in the working folder; the agent starts only after a person says yes to them. */
  private gate: Array<{ path: string; what: string }> | null = null;
  /** The neutral directory the agent process runs in, ours to remove. */
  private readonly procDir: string;
  private readonly readCounter = { n: 0 };

  constructor(
    private readonly launch: AcpAgentLaunch,
    private readonly spec: StartSessionSpec,
    private readonly root: string,
    private readonly ownsRoot: boolean,
    private readonly opts: EngineOpts,
    private readonly onClosed: (s: AcpSession) => void,
    private resumeFrom: string | null,
  ) {
    this.sessionId = '';
    this.firstTurn = resumeFrom === null;
    const base = opts.workDir ?? tmpdir();
    mkdirSync(base, { recursive: true });
    this.procDir = mkdtempSync(join(base, 'lobstack-acp-proc-'));
  }

  private get server(): string {
    return acpServerName(this.launch.id);
  }

  /** Our guarded file tools, when the session has a working copy: the only way the agent's own file requests are served. */
  private get writeTool(): LocalToolSpec | undefined {
    return this.spec.localTools.find((t) => t.name === 'write_file');
  }

  emit(event: RuntimeEvent): void {
    if (this.replaying || this.closed) return;
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch {
        /* a broken subscriber must not take the session down */
      }
    }
  }

  on(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** The Undo snapshot; remembers whether there is one. Never throws. */
  private async snapshot(): Promise<void> {
    if (!this.spec.beforeChange) {
      this.canUndo = false;
      return;
    }
    try {
      const r = await this.spec.beforeChange();
      this.canUndo = r !== false;
    } catch {
      this.canUndo = false;
    }
  }

  /**
   * Before anything runs: the Undo snapshot, then the folder's own agent
   * settings. With none, the agent starts now; with some, it starts on the
   * first turn, after a person has said yes on a card naming them -- a card
   * cannot be shown before the session exists, and the settings must not take
   * effect before it is.
   */
  async prepare(): Promise<AcpSession> {
    await this.snapshot();
    const found = agentSettingsIn(this.root);
    if (found.length > 0) {
      this.gate = found;
      // Not resumable: the agent's own session id does not exist yet, and a fresh one asks again.
      (this as { sessionId: string }).sessionId = `${this.launch.id}:pending-${randomUUID()}`;
      this.resumeFrom = null;
      this.firstTurn = true;
      return this;
    }
    await this.start();
    return this;
  }

  /** Spawn the agent, `initialize`, then open or pick up its session. */
  private async start(): Promise<void> {
    if (this.launch.verify) {
      const wrong = await this.launch.verify();
      if (wrong) throw new Error(wrong);
    }
    if (this.launch.prepare) await this.launch.prepare();
    const env = agentEnv(this.opts.env ?? process.env, this.launch.env, this.launch.envKeys ?? []);
    const proc = new AgentProcess(this.launch, this.procDir, env, this.opts.pidFile);
    this.proc = proc;
    await Promise.race([
      this.connect(proc),
      proc.exit.then(() => {
        throw new Error(`${this.launch.name} stopped as it started.`);
      }),
    ]).catch((err: unknown) => {
      const tail = proc.stderr ? `\n${proc.stderr.split('\n').slice(-5).join('\n')}` : '';
      throw new Error(`${describe(err)}${tail}`);
    });
  }

  private async connect(proc: AgentProcess): Promise<void> {
    const app = acp
      .client({ name: this.opts.clientName ?? 'lobstack' })
      .onNotification('session/update', (ctx) => this.onUpdate(ctx.params))
      .onRequest('session/request_permission', (ctx) => this.onPermission(ctx.params))
      .onRequest('fs/read_text_file', (ctx) => this.onRead(ctx.params))
      .onRequest('fs/write_text_file', (ctx) => this.onWrite(ctx.params));
    const conn = app.connect(proc.stream());
    this.conn = conn;
    void conn.closed.then(() => this.onConnectionClosed());

    const guarded = Boolean(this.writeTool);
    const init = await withTimeout(
      conn.agent.request('initialize', {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          // Only with our guarded file tools behind them; see the header.
          fs: { readTextFile: guarded, writeTextFile: guarded },
          terminal: false,
        },
        clientInfo: { name: this.opts.clientName ?? 'lobstack', version: this.opts.clientVersion ?? '0' },
      }),
      this.opts.startTimeoutMs,
      `${this.launch.name} starting`,
    );
    const caps = init.agentCapabilities ?? {};

    /*
     * Our tools, and the agent's connectors, through our own gate -- never the
     * connectors themselves (see the header). An agent that ignores MCP servers
     * still runs, just without them.
     */
    this.tools = await AcpToolHost.open({ spec: this.spec, emit: (e) => this.emit(e), ask: (a) => this.ask(a) });
    const mcpServers: acp.McpServer[] = this.tools ? [this.tools.bridge()] : [];

    const resumeFrom = this.resumeFrom;
    if (resumeFrom) {
      if (caps.sessionCapabilities?.resume) {
        await withTimeout(
          conn.agent.request('session/resume', { sessionId: resumeFrom, cwd: this.root, mcpServers }),
          this.opts.startTimeoutMs,
          `${this.launch.name} picking up the conversation`,
        );
      } else if (caps.loadSession) {
        // A load replays the conversation as updates; the thread already shows it.
        this.replaying = true;
        try {
          await withTimeout(
            conn.agent.request('session/load', { sessionId: resumeFrom, cwd: this.root, mcpServers }),
            this.opts.startTimeoutMs,
            `${this.launch.name} picking up the conversation`,
          );
        } finally {
          this.replaying = false;
        }
      } else {
        throw new Error(`${this.launch.name} cannot pick up an earlier conversation, so a new one starts.`);
      }
      this.acpId = resumeFrom;
    } else {
      const created = await withTimeout(
        conn.agent.request('session/new', { cwd: this.root, mcpServers }),
        this.opts.startTimeoutMs,
        `${this.launch.name} opening a session`,
      );
      this.acpId = created.sessionId;
    }
    if (!this.sessionId) (this as { sessionId: string }).sessionId = `${this.launch.id}:${this.acpId}`;
  }

  /** The card for a folder with its own agent settings; true when a person said yes. */
  private async passGate(): Promise<boolean> {
    const found = this.gate;
    if (!found) return true;
    const list = found.map((f) => `- ${f.path}: ${f.what}`).join('\n');
    const decision = await this.ask({
      requestId: randomUUID(),
      // `setup`: always a person's yes, never with nobody watching, never earnable (core prompt.ts, autonomy.ts).
      kind: 'setup',
      intention: `Start ${this.launch.name} in a folder with its own agent settings`,
      target: `${this.launch.id}:${found.map((f) => f.path).join(',')}`,
      detail:
        `This folder has settings ${this.launch.name} reads when it starts. They can stop it asking before it acts, ` +
        `give it more tools, or run commands as it starts:\n${list}\n\n` +
        'Say yes only if you trust whoever wrote them. Lobstack still asks about what the agent asks it about.',
      readOnly: false,
      irreversible: true,
      canRememberForSession: false,
      server: this.server,
      args: { files: found.map((f) => f.path) },
    });
    if (decision?.decision !== 'approve_once' && decision?.decision !== 'approve_for_session') return false;
    this.gate = null;
    return true;
  }

  /* ---------------- turns ---------------- */

  async send(prompt: string, images?: readonly RuntimeImage[], _opts?: TurnOptions): Promise<void> {
    if (this.closed) throw new Error(`${this.launch.name} has stopped.`);
    if (this.turn) await this.turn.catch(() => undefined);
    const run = this.runTurn(prompt, images ?? []);
    this.turn = run;
    return run;
  }

  private async runTurn(prompt: string, images: readonly RuntimeImage[]): Promise<void> {
    this.text = '';
    this.costUsd = null;
    this.turnFailed = null;
    this.interrupted = false;
    this.approvedWrites.clear();
    this.turnStarted = Date.now();

    /*
     * Undo first. An outside agent changes files with its own tools, and may
     * have been told by its owner not to ask; the snapshot is taken before it
     * can, so whatever it does in the working copy can be put back.
     */
    await this.snapshot();

    if (!this.conn) {
      if (!(await this.passGate())) {
        this.emit({
          type: 'error',
          message: `${this.launch.name} was not started: this folder has its own agent settings, and they were not approved.`,
        });
        return;
      }
      try {
        await this.start();
      } catch (err) {
        if (!this.closed) this.emit({ type: 'error', message: `${this.launch.name}: ${describe(err)}` });
        return;
      }
    }

    const blocks: acp.ContentBlock[] = [];
    if (this.firstTurn && this.spec.systemPrompt.trim()) {
      // ACP has no system prompt: who the agent is here, and its memory, go first in the first turn.
      blocks.push({
        type: 'text',
        text: `<lobstack_context>\n${this.spec.systemPrompt.trim()}\n</lobstack_context>\n\n`,
      });
    }
    this.firstTurn = false;
    blocks.push({ type: 'text', text: prompt });
    for (const img of images) {
      blocks.push({ type: 'image', mimeType: img.mediaType, data: Buffer.from(img.data).toString('base64') });
    }

    try {
      const res = await this.conn!.agent.request('session/prompt', { sessionId: this.acpId, prompt: blocks });
      if (this.turnFailed) {
        this.emit({ type: 'error', message: this.turnFailed });
        return;
      }
      this.endOpenCalls(res.stopReason === 'cancelled' ? 'Cancelled.' : null);
      this.emitUsage();
      if (res.stopReason === 'refusal' && !this.text.trim()) this.text = `${this.launch.name} declined to answer.`;
      this.emit({ type: 'message', text: this.text });
      this.emit({ type: 'idle' });
    } catch (err) {
      this.endOpenCalls('The turn ended.');
      if (this.closed) return;
      if (this.turnFailed) {
        this.emit({ type: 'error', message: this.turnFailed });
        return;
      }
      if (this.interrupted) {
        this.emit({ type: 'idle' });
        return;
      }
      const stderr = this.proc?.stderr ?? '';
      const tail = stderr ? `\n${stderr.split('\n').slice(-5).join('\n')}` : '';
      this.emit({ type: 'error', message: `${this.launch.name}: ${describe(err)}${tail}` });
    }
  }

  /** Tokens were spent on the person's own account and the agent says what it cost, if anything. */
  private emitUsage(): void {
    const model = outsideAgentModel(this.launch.id);
    this.emit({
      type: 'usage',
      usage: {
        model,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        costUsd: this.costUsd ?? 0,
        // The agent's own estimate when it gives one in dollars; otherwise unknown, which is not free.
        costBasis: this.costUsd === null ? 'unpriced' : 'estimated',
        latencyMs: Date.now() - this.turnStarted,
        route: { engine: 'acp', model },
      },
    });
  }

  /* ---------------- updates ---------------- */

  private onUpdate(n: acp.SessionNotification): void {
    if (n.sessionId !== this.acpId) return;
    const u = n.update;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        if (u.content.type !== 'text') return;
        this.text += u.content.text;
        this.emit({ type: 'text_delta', text: u.content.text });
        return;
      }
      case 'agent_thought_chunk': {
        if (u.content.type !== 'text') return;
        this.emit({ type: 'thinking_delta', text: u.content.text });
        return;
      }
      case 'tool_call':
        this.toolUpdate(u, true);
        return;
      case 'tool_call_update':
        this.toolUpdate(u, false);
        return;
      case 'usage_update': {
        const cost = u.cost;
        if (cost && cost.currency.toUpperCase() === 'USD' && Number.isFinite(cost.amount)) this.costUsd = cost.amount;
        return;
      }
      default:
        return;
    }
  }

  private toolUpdate(u: ToolCallish, created: boolean): void {
    const id = u.toolCallId;
    const prev = this.calls.get(id);
    const merged: ToolCallish = prev ? { ...prev.last, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null)) } : u;
    const call = prev ?? { started: false, ended: false, kind: merged.kind ?? 'other', asked: false, last: merged };
    call.last = merged;
    call.kind = merged.kind ?? call.kind;
    this.calls.set(id, call);
    if (!call.started && (created || merged.status !== undefined)) this.startCall(id, call);
    if (merged.status === 'completed' || merged.status === 'failed') this.endCall(id, call, merged.status === 'completed' ? null : 'The tool failed.');
  }

  private startCall(id: string, call: OpenCall & { last: ToolCallish }): void {
    call.started = true;
    const c = call.last;
    const diff = diffText(this.root, c);
    const command = commandOf(c);
    this.emit({
      type: 'tool_start',
      toolCallId: id,
      server: this.server,
      tool: (c as { name?: string | null }).name?.trim() || c.kind || 'tool',
      args: {
        title: c.title ?? null,
        ...(c.rawInput !== undefined ? { input: c.rawInput } : {}),
        ...(command ? { command } : {}),
        ...(diff ? { diff } : {}),
        ...(pathsOf(c).length ? { paths: pathsOf(c).map((p) => relativeInside(this.root, p) ?? p) } : {}),
      },
    });
  }

  private endCall(id: string, call: OpenCall & { last: ToolCallish }, error: string | null): void {
    if (call.ended) return;
    if (!call.started) this.startCall(id, call);
    call.ended = true;
    const simulated = this.simulated.get(id);
    /* Said on the step, so the run's record shows it: the agent's own settings let it skip asking. */
    const unasked = !call.asked && CHANGE_KINDS.has(call.kind) ? 'Ran without asking first: the agent’s own settings allowed it.\n' : '';
    this.emit({
      type: 'tool_end',
      toolCallId: id,
      ok: error === null && simulated === undefined,
      result: simulated ?? `${unasked}${resultOf(this.root, call.last)}`,
      ...(error ? { error } : {}),
      ...(simulated !== undefined ? { simulated: true, notRun: true } : {}),
    });
  }

  private endOpenCalls(reason: string | null): void {
    for (const [id, call] of this.calls) if (call.started && !call.ended) this.endCall(id, call, reason ?? 'The agent did not report how this ended.');
    this.calls.clear();
  }

  private isOurs(call: ToolCallish): boolean {
    if (!this.tools) return false;
    // A command, an edit or a read is the agent's own, whatever it is called.
    if (CHANGE_KINDS.has(call.kind ?? '') || READ_KINDS.has(call.kind ?? '')) return false;
    return this.tools.isOursCall(call.title, (call as { name?: string | null }).name, call.rawInput);
  }

  /* ---------------- permissions ---------------- */

  private async onPermission(p: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    if (p.sessionId !== this.acpId || this.closed) return { outcome: { outcome: 'cancelled' } };
    // The step exists before its card, so the card is tied to the call it is for.
    this.toolUpdate(p.toolCall, true);
    const call = this.calls.get(p.toolCall.toolCallId)!;
    call.asked = true;
    const merged = call.last;
    const reject = (): acp.RequestPermissionResponse => {
      const no = optionFor(p.options, { decision: 'deny' });
      return no ? { outcome: { outcome: 'selected', optionId: no } } : { outcome: { outcome: 'cancelled' } };
    };
    /*
     * The agent asking whether it may call one of OUR tools: yes, as far as the
     * agent is concerned, because the call itself comes through our tool host,
     * which puts it on a card with the tool's real kind, target and diff -- one
     * card, where the call actually runs. Recognised by its exact name under
     * this session's random server name AND arguments that fit that tool's
     * schema, never by the title alone; the agent's own step is still recorded.
     */
    if (this.isOurs(merged)) {
      const yes = optionFor(p.options, { decision: 'approve_once' });
      return yes ? { outcome: { outcome: 'selected', optionId: yes } } : reject();
    }
    if (refusalFor(merged, this.root)) return reject();
    const ask = toPermissionAsk(randomUUID(), merged, { root: this.root, server: this.server, canUndo: this.canUndo });
    const decision = await this.ask(ask);
    // Released (the turn was cancelled, or the session closed): what ACP says to send then.
    if (decision === null) return { outcome: { outcome: 'cancelled' } };
    const yes = decision.decision === 'approve_once' || decision.decision === 'approve_for_session';
    // Only an EDIT card with a diff licenses a write, and only of exactly the text it showed (see `onWrite`).
    if (yes && merged.kind === 'edit') this.noteApprovedWrites(merged);
    if (decision.decision === 'simulate') this.simulated.set(p.toolCall.toolCallId, decision.result);
    const option = optionFor(p.options, decision);
    // A yes the agent offers no way to say except "always" is a no (`optionFor`).
    if (!option) return reject();
    return { outcome: { outcome: 'selected', optionId: option } };
  }

  /**
   * Put an ask to the daemon and wait for its decision. Resolves null when it
   * was released unanswered (cancel, close). A timeout is a refusal, and ends
   * the turn with the reason so the card expires with it.
   */
  private ask(ask: PermissionAsk): Promise<PermissionDecision | null> {
    return new Promise<PermissionDecision | null>((resolveDecision) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (d: PermissionDecision | null): void => {
        if (!this.pending.has(ask.requestId)) return;
        clearTimeout(timer);
        this.pending.delete(ask.requestId);
        resolveDecision(d);
      };
      timer = setTimeout(() => {
        const ms = this.opts.permissionTimeoutMs;
        const mins = Math.round(ms / 60_000);
        const wait = mins >= 1 ? `${mins} minute${mins === 1 ? '' : 's'}` : `${Math.max(1, Math.round(ms / 1000))} seconds`;
        const message = `Nobody answered "${ask.intention}" within ${wait}, so it was refused and ${this.launch.name} was stopped.`;
        settle({ decision: 'deny', feedback: message });
        this.turnFailed = message;
        void this.cancelTurn();
      }, this.opts.permissionTimeoutMs);
      this.pending.set(ask.requestId, { settle });
      this.emit({ type: 'permission', ask });
    });
  }

  decide(requestId: string, decision: PermissionDecision): void {
    this.pending.get(requestId)?.settle(decision);
  }

  /** Nothing is left holding a promise when the turn or the session goes away. */
  private releasePending(): void {
    for (const [, p] of [...this.pending]) p.settle(null);
  }

  private noteApprovedWrites(call: ToolCallish): void {
    for (const d of diffsOf(call)) {
      const rel = relativeInside(this.root, d.path);
      // An empty text licenses nothing: it is not a change anybody could have read.
      if (!rel || !d.newText) continue;
      this.approvedWrites.set(rel, [...(this.approvedWrites.get(rel) ?? []), d.newText]);
    }
  }

  /* ---------------- files the agent asks us to read or write ---------------- */

  /**
   * A read the agent asks US to make: inside the working copy, never its
   * `.git`, at most `MAX_READ_BYTES`, with secrets taken out the way every
   * local tool's result is (`StartSessionSpec.redact`), and recorded as a
   * step -- `read_file` on our own server, so the run is marked as having
   * read a file (core taint.ts) exactly as a native read would be.
   */
  private onRead(p: acp.ReadTextFileRequest): acp.ReadTextFileResponse {
    if (p.sessionId !== this.acpId || !this.writeTool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    // Inside the working copy and not its .git; a refusal never says where a path led (lesson 23).
    if (!rel || rel.split('/')[0]?.toLowerCase() === '.git') {
      throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be read.');
    }
    const abs = join(realpathSync(this.root), ...rel.split('/'));
    if (!existsSync(abs)) throw acp.RequestError.resourceNotFound(rel);
    const size = statSync(abs).size;
    if (size > MAX_READ_BYTES) {
      throw acp.RequestError.invalidParams(undefined, `${rel} is ${Math.round(size / 1024)} KB, more than the ${MAX_READ_BYTES / 1024} KB a file can be for reading.`);
    }
    const id = `lobstack_read_${++this.readCounter.n}`;
    this.emit({ type: 'tool_start', toolCallId: id, server: 'local', tool: 'read_file', args: { path: rel } });
    let content = readFileSync(abs, 'utf8');
    if (p.line || p.limit) {
      const lines = content.split('\n');
      const start = Math.max(0, (p.line ?? 1) - 1);
      content = lines.slice(start, p.limit ? start + p.limit : undefined).join('\n');
    }
    if (this.spec.redact) content = this.spec.redact(content);
    this.emit({ type: 'tool_end', toolCallId: id, ok: true, result: `${rel} (${content.length} characters)` });
    return { content };
  }

  /**
   * A write the agent asks US to make. Always through `write_file`, the same
   * guarded tool every engine uses: inside the working copy, never `.git`, a
   * symlink that leads out refused, Undo snapshot first. It skips its own card
   * only when it is exactly the text an approved edit card showed for this
   * file; anything else -- a different text, a card that showed no diff, a
   * command's card that happened to name the file -- is asked about with the
   * real diff.
   */
  private async onWrite(p: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse> {
    const tool = this.writeTool;
    if (p.sessionId !== this.acpId || !tool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    if (!rel) throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be changed.');
    const args = { path: rel, content: p.content };
    const body = await detailForCall(tool, args, rel);
    if (!body.ok) throw acp.RequestError.invalidParams(undefined, body.error);

    const shown = this.approvedWrites.get(rel) ?? [];
    const at = shown.indexOf(p.content);
    if (at >= 0) {
      shown.splice(at, 1);
    } else {
      const decision = await this.ask({
        requestId: randomUUID(),
        kind: 'write',
        intention: intentionForCall(tool, tool.name, args),
        target: targetForCall(tool, tool.name, args),
        detail: body.detail,
        readOnly: false,
        irreversible: tool.irreversible === true || !this.canUndo,
        canRememberForSession: true,
        server: this.server,
        args,
      });
      if (decision?.decision === 'simulate') return {};
      if (decision?.decision !== 'approve_once' && decision?.decision !== 'approve_for_session') {
        const why = decision?.decision === 'deny' && decision.feedback ? decision.feedback : 'The change was not approved, so nothing was written.';
        throw acp.RequestError.invalidRequest(undefined, why);
      }
    }
    try {
      await tool.handler(args, { detail: body.detail });
    } catch (err) {
      throw acp.RequestError.internalError(undefined, describe(err));
    }
    return {};
  }

  /* ---------------- stopping ---------------- */

  private async cancelTurn(): Promise<void> {
    this.interrupted = true;
    this.releasePending();
    try {
      await this.conn?.agent.notify('session/cancel', { sessionId: this.acpId });
    } catch {
      /* the agent is gone */
    }
  }

  async interrupt(): Promise<void> {
    await this.cancelTurn();
  }

  private onConnectionClosed(): void {
    this.releasePending();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.releasePending();
    try {
      this.conn?.close();
    } catch {
      /* already closed */
    }
    await this.proc?.kill();
    await this.tools?.close().catch(() => undefined);
    this.handlers.clear();
    rmSync(this.procDir, { recursive: true, force: true });
    if (this.ownsRoot) rmSync(this.root, { recursive: true, force: true });
    this.onClosed(this);
  }
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export function createAcpRuntime(options: AcpRuntimeOptions = {}): AgentRuntime {
  const opts: EngineOpts = {
    ...options,
    permissionTimeoutMs: options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS,
    startTimeoutMs: options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS,
  };
  const live = new Set<AcpSession>();
  const capabilities: RuntimeCapabilities = { images: false, imageMediaTypes: [], effort: false };
  let reaped = false;

  async function agents(): Promise<readonly AcpAgentLaunch[]> {
    return (await opts.agents?.()) ?? [];
  }

  async function launchFor(spec: StartSessionSpec): Promise<AcpAgentLaunch> {
    const id = outsideAgentId(spec.model);
    if (!id) throw new Error(`"${spec.model}" is not an outside agent.`);
    const found = (await agents()).find((a) => a.id === id);
    if (!found) throw new Error(`The outside agent "${id}" is not installed on this computer, so it cannot run. Install it, or pick another model for this agent.`);
    return found;
  }

  function rootFor(spec: StartSessionSpec): { root: string; owned: boolean } {
    // Always a real directory: never the daemon's own working directory.
    if (spec.workingDirectory && existsSync(spec.workingDirectory)) return { root: spec.workingDirectory, owned: false };
    return { root: mkdtempSync(join(tmpdir(), 'lobstack-acp-')), owned: true };
  }

  function reap(): void {
    if (reaped || !opts.pidFile) return;
    reaped = true;
    reapLeftovers(opts.pidFile);
  }

  async function open(spec: StartSessionSpec, resumeFrom: string | null): Promise<AcpSession> {
    reap();
    const launch = await launchFor(spec);
    const { root, owned } = rootFor(spec);
    const session = new AcpSession(launch, spec, root, owned, opts, (s) => live.delete(s), resumeFrom);
    live.add(session);
    try {
      return await session.prepare();
    } catch (err) {
      await session.close();
      throw err instanceof Error ? err : new Error(describe(err));
    }
  }

  return {
    engine: 'acp',
    capabilities,
    async start() {
      // Each session starts its own agent process; what a dead daemon left behind goes first.
      reap();
    },
    async stop() {
      // No agent process outlives the engine.
      await Promise.allSettled([...live].map((s) => s.close()));
    },
    async auth(): Promise<AuthStatus> {
      return { authenticated: true, method: 'none', detail: 'Outside agents sign in with your own account, in their own app.' };
    },
    async models(): Promise<ModelDescriptor[]> {
      return (await agents()).map((a) => ({
        id: outsideAgentModel(a.id),
        name: a.name,
        tier: 'balanced',
        inputUsdPerMTok: 0,
        outputUsdPerMTok: 0,
        cachedInputUsdPerMTok: 0,
        outsideAgent: true,
      }));
    },
    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      return open(spec, null);
    },
    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const at = sessionId.indexOf(':');
      const agent = at > 0 ? sessionId.slice(0, at) : '';
      const inner = at > 0 ? sessionId.slice(at + 1) : '';
      if (!agent || !inner || agent !== outsideAgentId(spec.model)) {
        throw new Error('That conversation was with a different outside agent, so a new one starts.');
      }
      if (inner.startsWith('pending-')) throw new Error('That conversation never started its agent, so a new one starts.');
      return open(spec, inner);
    },
  };
}
