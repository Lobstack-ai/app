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
 *   initialize, session/new        -> startSession (cwd = the run's working copy)
 *   session/resume | session/load  -> resumeSession, when the agent supports one
 *   session/prompt                 -> send; its response ends the turn: usage, message, idle
 *   session/cancel                 -> interrupt
 *   session/update                 -> text_delta, thinking_delta, tool_start, tool_end
 *   session/request_permission     -> a `permission` event, so the approval card,
 *                                     the agent's rules, taint and earned autonomy
 *                                     all decide it, exactly as for our own tools
 *   fs/read_text_file, fs/write_text_file
 *                                  -> only when the session has our guarded file
 *                                     tools (a repository is bound): a write goes
 *                                     through `write_file` itself, so the path guard,
 *                                     the diff on the card and the Undo snapshot are
 *                                     the ones every engine uses. Without them the
 *                                     capability is not advertised.
 *   terminal/*                     -> not advertised. The agent runs commands itself,
 *                                     after asking (an `execute` permission).
 *
 * THE SAFETY MODEL, SAID PLAINLY
 *
 *   - Every permission the agent asks for is put to the daemon, never answered
 *     here. A timeout, a closed session or a stopped engine is a refusal.
 *   - "Allow for this session" is never passed on as the agent's own
 *     `allow_always`: that would let the agent stop asking, and its idea of
 *     "the same thing" is not ours. The daemon keeps the session rule and keeps
 *     answering; the agent keeps asking.
 *   - Connectors are NOT handed to the agent. Handed over raw, a payments
 *     connector would be called by the agent under the agent's rules, not ours.
 *     They reach it only through our own tool server, which gates every call.
 *   - What an outside agent does with its OWN tools without asking (a person
 *     can tell Claude Code to stop asking, in Claude Code's own settings) is
 *     outside what any host can stop. Two things still hold: the turn starts
 *     with an Undo snapshot (`beforeChange`), so whatever it changed in the
 *     working copy can be put back, and every such call is a step in the run.
 *   - The agent process, and anything it started, is killed when the session
 *     closes or the engine stops: its own process group on macOS and Linux,
 *     `taskkill /T` on Windows (lessons: `child.kill()` does not kill what the
 *     child started).
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';

import * as acp from '@agentclientprotocol/sdk';
import {
  outsideAgentId,
  outsideAgentModel,
  unifiedDiff,
  type AgentRuntime,
  type ApprovalKind,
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
import { detailForCall, intentionForCall, targetForCall } from './wire.js';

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
  /** Added to the person's own environment for this agent only. */
  env?: Readonly<Record<string, string>>;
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
  /** The environment agents start from. Default: this process's, without Lobstack's own settings. */
  env?: NodeJS.ProcessEnv;
  /** Sent as `clientInfo`. */
  clientName?: string;
  clientVersion?: string;
}

const DEFAULT_PERMISSION_TIMEOUT_MS = 60 * 60_000;
const DEFAULT_START_TIMEOUT_MS = 120_000;
const KILL_GRACE_MS = 2_000;
const STDERR_KEEP = 8 * 1024;
const MAX_RESULT_CHARS = 20_000;

/** Where an outside agent's own tool calls say they came from: never a connector's name. */
export function acpServerName(agentId: string): string {
  return `acp:${agentId}`;
}

/**
 * The environment an agent starts with: the person's own -- it signs in with
 * their account, and needs their PATH, HOME and network settings (lesson 53)
 * -- minus Lobstack's own configuration, which is none of its business.
 */
export function agentEnv(base: NodeJS.ProcessEnv, extra?: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (/^(HARNESS_|LOBSTACK_)/i.test(k)) continue;
    out[k] = v;
  }
  return { ...out, ...(extra ?? {}) };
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

  constructor(launch: AcpAgentLaunch, cwd: string, env: Record<string, string>) {
    this.child = spawn(launch.command, [...launch.args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so closing it takes whatever it started too.
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    this.exit = new Promise((resolveExit) => {
      this.child.once('exit', () => {
        this.exited = true;
        resolveExit();
      });
      this.child.once('error', () => {
        this.exited = true;
        resolveExit();
      });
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

  get alive(): boolean {
    return !this.exited;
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
    target = join(base, rel0);
  }
  const rel = relative(base, target);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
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

/**
 * The agent's ask, as ours. `readOnly` is the agent's own declaration of the
 * call's kind, never a guess from its name; an unknown kind changes things.
 */
export function toPermissionAsk(
  requestId: string,
  call: ToolCallish,
  ctx: { root: string; server: string; canUndo: boolean },
): PermissionAsk {
  const kind = call.kind ?? 'other';
  const title = (call.title ?? '').trim() || `${kind} (no description)`;
  const paths = pathsOf(call).map((p) => relativeInside(ctx.root, p) ?? p);
  const base = {
    requestId,
    intention: title,
    server: ctx.server,
    toolCallId: call.toolCallId,
    args: call.rawInput ?? null,
    // See the header: "for this session" is kept by the daemon, so it is meaningful.
    canRememberForSession: true,
  };
  let ask: Omit<PermissionAsk, keyof typeof base>;
  switch (kind) {
    case 'execute': {
      const command = commandOf(call) ?? title;
      ask = { kind: 'shell', target: command, detail: command, readOnly: false };
      break;
    }
    case 'edit':
    case 'delete':
    case 'move': {
      const diff = diffText(ctx.root, call);
      ask = {
        kind: 'write',
        target: paths.join(', ') || title,
        detail: diff || pretty(call.rawInput) || title,
        readOnly: false,
        // A deleted file comes back with Undo only where there is a snapshot to restore it from.
        ...(kind === 'delete' && !ctx.canUndo ? { irreversible: true } : {}),
      };
      break;
    }
    case 'fetch': {
      const url = urlOf(call) ?? title;
      ask = { kind: 'url', target: url, detail: url, readOnly: false };
      break;
    }
    case 'read':
    case 'search':
    case 'think': {
      ask = { kind: 'read', target: paths.join(', ') || title, detail: pretty(call.rawInput) || title, readOnly: true };
      break;
    }
    default: {
      const name = (call as { name?: string | null }).name?.trim();
      ask = { kind: 'other' as ApprovalKind, target: name || title, detail: pretty(call.rawInput) || title, readOnly: false };
    }
  }
  return { ...base, ...ask } as PermissionAsk;
}

/**
 * Our decision, as one of the options the agent offered.
 *
 * Never `allow_always`, unless it is the only yes the agent offered: an
 * agent-side "always" would let the agent stop asking, and the daemon's own
 * session rule already answers the next ask (see the header). Null means no
 * option fits, which is sent as a refusal.
 */
export function optionFor(options: readonly acp.PermissionOption[], decision: PermissionDecision): string | null {
  const byKind = (k: acp.PermissionOptionKind): string | undefined => options.find((o) => o.kind === k)?.optionId;
  switch (decision.decision) {
    case 'approve_once':
    case 'approve_for_session':
      return byKind('allow_once') ?? byKind('allow_always') ?? null;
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

class AcpSession implements RuntimeSession {
  readonly sessionId: string;
  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pending = new Map<string, Pending>();
  private readonly calls = new Map<string, OpenCall & { last: ToolCallish }>();
  /** Files the person approved a change to through the agent's own card, this turn, with the text it showed. */
  private readonly approvedWrites = new Map<string, string[]>();
  private readonly simulated = new Map<string, string>();
  private acpId = '';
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

  constructor(
    private readonly launch: AcpAgentLaunch,
    private readonly proc: AgentProcess,
    private readonly spec: StartSessionSpec,
    private readonly root: string,
    private readonly opts: Required<Pick<AcpRuntimeOptions, 'permissionTimeoutMs' | 'startTimeoutMs'>> & AcpRuntimeOptions,
    private readonly onClosed: (s: AcpSession) => void,
    resumed: boolean,
  ) {
    this.sessionId = '';
    this.firstTurn = !resumed;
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

  /** Connect, `initialize`, then open or pick up the agent's session. Returns this, with its id set. */
  async open(resumeFrom: string | null): Promise<AcpSession> {
    const app = acp
      .client({ name: this.opts.clientName ?? 'lobstack' })
      .onNotification('session/update', (ctx) => this.onUpdate(ctx.params))
      .onRequest('session/request_permission', (ctx) => this.onPermission(ctx.params))
      .onRequest('fs/read_text_file', (ctx) => this.onRead(ctx.params))
      .onRequest('fs/write_text_file', (ctx) => this.onWrite(ctx.params));
    const conn = app.connect(this.proc.stream());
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
    (this as { sessionId: string }).sessionId = `${this.launch.id}:${this.acpId}`;
    return this;
  }

  /* ---------------- turns ---------------- */

  async send(prompt: string, images?: readonly RuntimeImage[], _opts?: TurnOptions): Promise<void> {
    if (this.closed || !this.conn) throw new Error(`${this.launch.name} has stopped.`);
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
    if (this.spec.beforeChange) await this.spec.beforeChange().catch(() => undefined);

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
      const tail = this.proc.stderr ? `\n${this.proc.stderr.split('\n').slice(-5).join('\n')}` : '';
      this.emit({ type: 'error', message: this.turnFailed ?? `${this.launch.name}: ${describe(err)}${tail}` });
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
    /* A call to one of OUR tools: the tool host reports it, with the real tool and result, so the agent's echo of it is not a second step. */
    if (this.isOurs(merged)) {
      call.started = true;
      call.ended = true;
      this.calls.set(id, call);
      return;
    }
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
    // Only a call the agent does not classify as a change of its own: a command or an edit is never ours.
    if (CHANGE_KINDS.has(call.kind ?? '')) return false;
    return this.tools.isOurs(call.title, (call as { name?: string | null }).name);
  }

  /* ---------------- permissions ---------------- */

  private async onPermission(p: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    if (p.sessionId !== this.acpId || this.closed) return { outcome: { outcome: 'cancelled' } };
    // The step exists before its card, so the card is tied to the call it is for.
    this.toolUpdate(p.toolCall, true);
    const call = this.calls.get(p.toolCall.toolCallId)!;
    /*
     * The agent asking whether it may call one of OUR tools: yes, as far as the
     * agent is concerned, because the call itself comes through our tool host,
     * which puts it on a card with the tool's real kind, target and diff. One
     * card, at the place the call actually runs.
     */
    if (this.isOurs(call.last)) {
      const yes = optionFor(p.options, { decision: 'approve_once' });
      return yes ? { outcome: { outcome: 'selected', optionId: yes } } : { outcome: { outcome: 'cancelled' } };
    }
    call.asked = true;
    const merged = call.last;
    const ask = toPermissionAsk(randomUUID(), merged, { root: this.root, server: this.server, canUndo: Boolean(this.spec.beforeChange) });
    const decision = await this.ask(ask);
    // Released (the turn was cancelled, or the session closed): what ACP says to send then.
    if (decision === null) return { outcome: { outcome: 'cancelled' } };
    const yes = decision.decision === 'approve_once' || decision.decision === 'approve_for_session';
    if (yes && CHANGE_KINDS.has(merged.kind ?? '')) this.noteApprovedWrites(merged);
    if (decision.decision === 'simulate') this.simulated.set(p.toolCall.toolCallId, decision.result);
    const option = optionFor(p.options, decision);
    if (!option) return { outcome: { outcome: 'cancelled' } };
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
    const diffs = diffsOf(call);
    for (const path of pathsOf(call)) {
      const rel = relativeInside(this.root, path);
      if (!rel) continue;
      const shown = diffs.filter((d) => d.path === path).map((d) => d.newText);
      this.approvedWrites.set(rel, shown);
    }
  }

  /* ---------------- files the agent asks us to read or write ---------------- */

  private onRead(p: acp.ReadTextFileRequest): acp.ReadTextFileResponse {
    if (p.sessionId !== this.acpId || !this.writeTool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    // Inside the working copy and not its .git; a refusal never says where a path led (lesson 23).
    if (!rel || rel.split('/')[0]?.toLowerCase() === '.git') {
      throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be read.');
    }
    const abs = join(realpathSync(this.root), ...rel.split('/'));
    if (!existsSync(abs)) throw acp.RequestError.resourceNotFound(rel);
    let content = readFileSync(abs, 'utf8');
    if (p.line || p.limit) {
      const lines = content.split('\n');
      const start = Math.max(0, (p.line ?? 1) - 1);
      content = lines.slice(start, p.limit ? start + p.limit : undefined).join('\n');
    }
    return { content };
  }

  /**
   * A write the agent asks US to make. Always through `write_file`, the same
   * guarded tool every engine uses: inside the working copy, never `.git`, a
   * symlink that leads out refused, Undo snapshot first. It is put to the
   * daemon as its own ask unless the person has just approved this file's
   * change on the agent's card and the text being written contains what that
   * card showed; a write that does not match what was shown is asked about
   * again, with the real diff.
   */
  private async onWrite(p: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse> {
    const tool = this.writeTool;
    if (p.sessionId !== this.acpId || !tool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    if (!rel) throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be changed.');
    const args = { path: rel, content: p.content };
    const body = await detailForCall(tool, args, rel);
    if (!body.ok) throw acp.RequestError.invalidParams(undefined, body.error);

    const shown = this.approvedWrites.get(rel);
    const matches = shown !== undefined && shown.every((t) => !t || p.content.includes(t));
    if (shown !== undefined) this.approvedWrites.delete(rel);
    if (!matches) {
      const decision = await this.ask({
        requestId: randomUUID(),
        kind: 'write',
        intention: intentionForCall(tool, tool.name, args),
        target: targetForCall(tool, tool.name, args),
        detail: body.detail,
        readOnly: false,
        irreversible: tool.irreversible === true,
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
    await this.proc.kill();
    await this.tools?.close().catch(() => undefined);
    this.handlers.clear();
    this.onClosed(this);
  }
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export function createAcpRuntime(options: AcpRuntimeOptions = {}): AgentRuntime {
  const opts = {
    ...options,
    permissionTimeoutMs: options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS,
    startTimeoutMs: options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS,
  };
  const live = new Set<AcpSession>();
  const capabilities: RuntimeCapabilities = { images: false, imageMediaTypes: [], effort: false };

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

  function rootFor(spec: StartSessionSpec): string {
    // Always a real directory: never the daemon's own working directory.
    if (spec.workingDirectory && existsSync(spec.workingDirectory)) return spec.workingDirectory;
    return mkdtempSync(join(tmpdir(), 'lobstack-acp-'));
  }

  async function open(spec: StartSessionSpec, resumeFrom: string | null): Promise<AcpSession> {
    const launch = await launchFor(spec);
    const root = rootFor(spec);
    const proc = new AgentProcess(launch, root, agentEnv(opts.env ?? process.env, launch.env));
    const session = new AcpSession(launch, proc, spec, root, opts, (s) => live.delete(s), resumeFrom !== null);
    live.add(session);
    try {
      await Promise.race([
        session.open(resumeFrom),
        proc.exit.then(() => {
          throw new Error(`${launch.name} stopped as it started.${proc.stderr ? `\n${proc.stderr.split('\n').slice(-5).join('\n')}` : ''}`);
        }),
      ]);
      return session;
    } catch (err) {
      await session.close();
      const tail = proc.stderr && !describe(err).includes(proc.stderr.slice(-40)) ? `\n${proc.stderr.split('\n').slice(-5).join('\n')}` : '';
      throw new Error(`${describe(err)}${tail}`);
    }
  }

  return {
    engine: 'acp',
    capabilities,
    async start() {
      /* Nothing to connect to: each session starts its own agent process. */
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
      return open(spec, inner);
    },
  };
}
