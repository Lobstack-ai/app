/**
 * Our tools for an outside agent: memory, channels, ask a teammate, hand off,
 * payments that ask first, routines, the working-copy file tools -- and the
 * agent's connectors -- served to it as one local stdio MCP server.
 *
 * WHY A SERVER, AND WHY THIS SHAPE
 *
 * An outside agent only knows how to call tools it was given as MCP servers in
 * `session/new`. Our tools are closures inside the daemon (`LocalToolSpec.handler`)
 * and its connectors are `McpServerSpec`s whose processes must hold the
 * person's credentials on OUR side, never the agent's. So the agent is given
 * one tiny stdio MCP server -- a bridge, written next to the session and run
 * with this process's own Node -- that forwards `tools/list` and `tools/call`
 * over a loopback socket to the host below, which runs each call through the
 * same steps every engine runs a tool call through:
 *
 *   1. the arguments are checked against the tool's schema (toolArgs.ts), and
 *      a call that does not fit never runs and is never put on a card;
 *   2. a call that is not read-only, or a read a stricter rule covers
 *      (`askAboutRead`), is a `permission` event with the tool's own kind,
 *      target, heading and diff, and connector calls a fingerprint -- the same
 *      helpers (wire.ts) the Gateway and own-key engines use;
 *   3. a yes runs the tool's own handler (or the connector, through `McpPool`),
 *      a no or a dry run does not, and the result is labelled as ours or a
 *      stranger's exactly as for the native engines.
 *
 * The bridge holds no tools and no secrets: only a port and a one-time token.
 * The host refuses any connection that does not present that token first.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  splitToolImages,
  type ApprovalKind,
  type LocalToolSpec,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type StartSessionSpec,
  withEdits,
} from '@harness/core';

import { McpPool, type McpTool } from './mcp.js';
import { ParsedArgsGate, argProblems } from './toolArgs.js';
import {
  NO_PARAMETERS,
  callFingerprint,
  connectorNote,
  detailForCall,
  describeError,
  intentionForCall,
  irreversibleWord,
  kindFor,
  localToolOutput,
  remoteToolOutput,
  targetForCall,
  unknownToolText,
  deniedText,
} from './wire.js';

/** What the host needs from the session it serves. */
export interface ToolHostSession {
  spec: StartSessionSpec;
  emit: (e: RuntimeEvent) => void;
  /** Put an ask to the daemon; null when it was released unanswered (the turn or session ended). */
  ask: (ask: PermissionAsk) => Promise<PermissionDecision | null>;
}

/** The stdio MCP server entry for ACP `session/new.mcpServers`. */
export interface BridgeServer {
  name: string;
  command: string;
  args: string[];
  env: Array<{ name: string; value: string }>;
}

/* ------------------------------------------------------------------ */
/* The bridge: a whole MCP stdio server in a few lines, no dependencies */
/* ------------------------------------------------------------------ */

/**
 * Written to a file rather than shipped as one, so a packaged daemon needs
 * nothing beside its bundle (lesson 26: a file loaded by path cannot be
 * bundled). Newline-delimited JSON-RPC on stdio, which is MCP's stdio framing.
 */
export const BRIDGE_SOURCE = String.raw`
const net = require('node:net');
const port = Number(process.env.ACP_TOOL_BRIDGE_PORT);
const token = process.env.ACP_TOOL_BRIDGE_TOKEN || '';
const sock = net.connect(port, '127.0.0.1');
let seq = 0; const waiting = new Map(); let buf = '';
sock.setEncoding('utf8');
sock.write(JSON.stringify({ token }) + '\n');
sock.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
sock.on('close', () => process.exit(0));
sock.on('error', () => process.exit(1));
const host = (msg) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); sock.write(JSON.stringify({ id, ...msg }) + '\n'); });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let inbuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { inbuf += d; let i; while ((i = inbuf.indexOf('\n')) >= 0) { const line = inbuf.slice(0, i); inbuf = inbuf.slice(i + 1); if (line.trim()) handle(JSON.parse(line)); } });
process.stdin.on('end', () => process.exit(0));
async function handle(req) {
  const reply = (result) => { if (req.id !== undefined) send({ jsonrpc: '2.0', id: req.id, result }); };
  const fail = (code, message) => { if (req.id !== undefined) send({ jsonrpc: '2.0', id: req.id, error: { code, message } }); };
  try {
    if (req.method === 'initialize') return reply({ protocolVersion: (req.params && req.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lobstack', version: '1' } });
    if (req.method === 'ping') return reply({});
    if (req.method === 'tools/list') { const r = await host({ op: 'list' }); return reply({ tools: r.tools }); }
    if (req.method === 'tools/call') { const r = await host({ op: 'call', name: req.params.name, arguments: req.params.arguments || {} }); return reply(r.result); }
    if (req.id !== undefined) fail(-32601, 'Method not found: ' + req.method);
  } catch (e) { fail(-32603, String(e && e.message || e)); }
}
`;

/* ------------------------------------------------------------------ */
/* The host                                                            */
/* ------------------------------------------------------------------ */

/** The MCP server name an agent sees our tools under. Random per session, so it is never mistaken for anything else. */
function serverNameFor(): string {
  return `lobstack-${randomBytes(3).toString('hex')}`;
}

/**
 * The gate itself, with no transport: list the tools, and run one call the way
 * every engine runs one (check, ask when it must, run on a yes). Shared by the
 * ACP tool host below and by the door an agent outside the app comes in
 * through (outsideMcp.ts), so neither has a copy of the steps.
 */
export class ToolGate {
  private readonly args: ParsedArgsGate;
  private seq = 0;

  private constructor(
    private readonly session: ToolHostSession,
    private readonly pool: McpPool | null,
    /** Prefix for the ids of the calls this gate records, so two gates in one run never share one. */
    private readonly idPrefix: string,
  ) {
    this.args = new ParsedArgsGate((name) => this.schemaOf(name));
  }

  /** A gate for a session, its connectors started. */
  static async open(session: ToolHostSession, idPrefix = 'lobstack'): Promise<ToolGate> {
    const pool = session.spec.mcpServers.length ? await McpPool.connect(session.spec.mcpServers) : null;
    return new ToolGate(session, pool, idPrefix);
  }

  /** The names the agent can call: ours by name, a connector's as `server__tool`. */
  toolNames(): string[] {
    return [...this.session.spec.localTools.map((t) => t.name), ...(this.pool?.tools() ?? []).map((t) => t.wireName)];
  }

  async close(): Promise<void> {
    await this.pool?.close().catch(() => undefined);
  }

  /** The connectors' tools, for an engine that picks one itself. */
  connectorTools(): McpTool[] {
    return this.pool?.tools() ?? [];
  }

  schemaOf(name: string): unknown {
    const local = this.session.spec.localTools.find((t) => t.name === name);
    if (local) return local.parameters ?? NO_PARAMETERS;
    return this.pool?.find(name)?.parameters;
  }

  listTools(): Array<Record<string, unknown>> {
    const local = this.session.spec.localTools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.parameters ?? NO_PARAMETERS,
      annotations: { readOnlyHint: t.readOnly, ...(t.irreversible ? { destructiveHint: true } : {}) },
    }));
    const remote = (this.pool?.tools() ?? []).map((t) => ({
      name: t.wireName,
      description: `${t.description} (from ${t.server})`,
      inputSchema: t.parameters,
      annotations: { readOnlyHint: t.readOnly, ...(t.destructive ? { destructiveHint: true } : {}) },
    }));
    return [...local, ...remote];
  }

  /**
   * One call, the way every engine runs one: check, ask when it must, run on a
   * yes. Never throws; whatever happens is a result the agent can read.
   */
  async call(name: string, rawArgs: unknown): Promise<GateResult> {
    const { text, ok } = await this.run(name, rawArgs);
    return { content: [{ type: 'text', text }], ...(ok ? {} : { isError: true }) };
  }

  /**
   * `call`, with what came back as it came: for a program (astac/engine.ts),
   * which reads the value itself rather than the words written for a model.
   * `mustAsk`: a card every time, even for a tool that says it only reads.
   * `starting` is told once the call is allowed and about to happen, unless it only reads.
   */
  /** `starting` is told once it is allowed and about to happen. Words back from it are why it shouldn't go ahead after all. */
  async run(name: string, rawArgs: unknown, starting?: (args: unknown) => string | void, opts: { mustAsk?: boolean; /** Called once a person or a rule has said yes: it goes ahead when this gives true, and is dropped when it doesn't. */ hold?: () => Promise<boolean> } = {}): Promise<GateRun> {
    const { spec, emit } = this.session;
    const id = `${this.idPrefix}_${++this.seq}`;
    const text = (t: string, isError = false, raw: unknown = t): GateRun => ({ text: t, ok: !isError, raw });
    const local: LocalToolSpec | undefined = spec.localTools.find((t) => t.name === name);
    const remote: McpTool | undefined = local ? undefined : this.pool?.find(name);

    if (!local && !remote) {
      const msg = unknownToolText(name, spec.localTools.map((t) => t.name), this.pool?.tools() ?? []);
      emit({ type: 'tool_start', toolCallId: id, server: 'local', tool: name, args: null });
      emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: msg, notRun: true });
      return text(msg, true);
    }

    const verdict = this.args.check(id, name, rawArgs);
    if (verdict && !verdict.ok) {
      emit({ type: 'tool_start', toolCallId: id, server: remote ? remote.server : 'local', tool: remote ? remote.tool : name, args: verdict.args, argCheck: 'invalid' });
      emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: verdict.stepError, notRun: true });
      return text(verdict.message, true);
    }
    let parsed = verdict?.ok ? verdict.args : rawArgs;
    emit({
      type: 'tool_start',
      toolCallId: id,
      server: remote ? remote.server : 'local',
      tool: remote ? remote.tool : name,
      args: parsed,
      ...((local ? local.readOnly : remote?.readOnly) ? { readOnly: true } : {}),
      ...(verdict?.ok && verdict.argCheck ? { argCheck: verdict.argCheck } : {}),
    });

    const readOnly = !opts.mustAsk && (local ? local.readOnly : (remote?.readOnly ?? false));
    const kind: ApprovalKind = remote ? 'mcp' : kindFor(local);
    const ruledRead = readOnly && this.readIsRuled(kind, remote, local, name, parsed);
    let shown: { detail: string } | undefined;

    if (!readOnly || ruledRead) {
      const body = await detailForCall(remote ? undefined : local, parsed, JSON.stringify(parsed, null, 2));
      if (!body.ok) {
        emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: body.error, notRun: true });
        return text(`Error: ${body.error}`, true);
      }
      const decision = await this.session.ask({
        requestId: `apr_${randomBytes(8).toString('hex')}`,
        kind,
        intention: remote ? `Run ${remote.tool} on ${remote.server}` : intentionForCall(local, name, parsed),
        target: remote ? remote.tool : targetForCall(local, name, parsed),
        fingerprint: remote ? callFingerprint(parsed, remote.parameters) : null,
        detail: body.detail,
        readOnly,
        ...irreversibleWord(local, remote),
        canRememberForSession: !opts.mustAsk,
        ...(opts.mustAsk ? { mustAsk: true as const } : {}),
        server: remote?.server ?? null,
        toolCallId: id,
        args: parsed,
        takesEdits: true,
      });
      if (decision?.decision === 'simulate') {
        emit({ type: 'tool_end', toolCallId: id, ok: true, result: decision.result, simulated: true });
        return { ...text(decision.result), simulated: true };
      }
      if (decision?.decision !== 'approve_once' && decision?.decision !== 'approve_for_session') {
        emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: 'denied', notRun: true });
        const feedback = decision?.decision === 'deny' ? decision.feedback : undefined;
        return { ...text(deniedText(decision), true), denied: feedback ?? '', ...(feedback && decision?.decision === 'deny' && decision.by === 'person' ? { said: feedback } : {}) };
      }
      const edits = decision.decision === 'approve_once' ? decision.edits : undefined;
      parsed = withEdits(parsed, edits);
      /* Its words changed after it was shown, so there is no "as shown" to hold the tool to. */
      shown = edits ? undefined : { detail: body.detail };
      if (opts.hold && !(await opts.hold())) {
        const off = 'It was allowed, and then it wasn’t needed.';
        emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: off, notRun: true });
        return text(off, true);
      }
    }

    const stop = readOnly ? undefined : starting?.(parsed);
    if (typeof stop === 'string') {
      emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: stop, notRun: true });
      return text(stop, true);
    }
    if (remote) {
      const { ok, text: raw, raw: result } = await this.pool!.call(name, parsed);
      const note = await connectorNote(spec, { toolCallId: id, server: remote.server, tool: remote.tool, args: parsed, ok, result: result ?? raw });
      emit({ type: 'tool_end', toolCallId: id, ok, result: note ? `${raw}\n\n${note}` : raw, ...(ok ? {} : { error: raw }) });
      return text(remoteToolOutput(remote.server, remote.tool, raw, note), !ok, raw);
    }
    try {
      const { result: out } = splitToolImages(await local!.handler(parsed, shown));
      emit({ type: 'tool_end', toolCallId: id, ok: true, result: out });
      return text(localToolOutput(local!.name, out), false, out);
    } catch (err) {
      const msg = describeError(err);
      emit({ type: 'tool_end', toolCallId: id, ok: false, result: null, error: msg });
      return text(`Error: ${msg}`, true, msg);
    }
  }

  private readIsRuled(kind: ApprovalKind, remote: McpTool | undefined, local: LocalToolSpec | undefined, name: string, parsed: unknown): boolean {
    const gate = this.session.spec.askAboutRead;
    if (!gate) return false;
    try {
      return gate({
        requestId: '',
        kind,
        intention: '',
        target: remote ? remote.tool : targetForCall(local, name, parsed),
        detail: '',
        readOnly: true,
        canRememberForSession: false,
        server: remote?.server ?? null,
        args: parsed,
      });
    } catch {
      return false;
    }
  }
}

/** What `run` answers. */
export interface GateRun {
  /** The words a model reads. */
  text: string;
  ok: boolean;
  /** What the tool gave back, unwrapped: a value from one of ours, text from a connector's. */
  raw: unknown;
  /** Set when a person or a rule said no; their reason, or empty. */
  denied?: string;
  /** What a person typed with their no. Never a rule's reason. */
  said?: string;
  /** Set in a dry run: nothing was really done. */
  simulated?: boolean;
}

/** What a call answers: MCP's `tools/call` result. */
export interface GateResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export class AcpToolHost {
  readonly name = serverNameFor();
  private readonly token = randomBytes(32).toString('hex');
  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly gate: ToolGate,
    private readonly server: Server,
    private readonly port: number,
    private readonly dir: string,
  ) {}

  /** Start one for a session; null when it has no tools and no connectors to serve. */
  static async open(session: ToolHostSession): Promise<AcpToolHost | null> {
    const { spec } = session;
    if (spec.localTools.length === 0 && spec.mcpServers.length === 0) return null;
    const gate = await ToolGate.open(session);
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const dir = mkdtempSync(join(tmpdir(), 'lobstack-acp-tools-'));
    writeFileSync(join(dir, 'bridge.cjs'), BRIDGE_SOURCE);
    const host = new AcpToolHost(gate, server, port, dir);
    server.on('connection', (s) => host.accept(s));
    return host;
  }

  /** What `session/new` passes the agent. Run with this process's own Node (lesson 52). */
  bridge(): BridgeServer {
    return {
      name: this.name,
      command: process.execPath,
      args: [join(this.dir, 'bridge.cjs')],
      env: [
        { name: 'ACP_TOOL_BRIDGE_PORT', value: String(this.port) },
        { name: 'ACP_TOOL_BRIDGE_TOKEN', value: this.token },
      ],
    };
  }

  /** The names the agent can call: ours by name, a connector's as `server__tool`. */
  toolNames(): string[] {
    return this.gate.toolNames();
  }

  /**
   * Whether an agent's own tool call is a call to one of our tools through this
   * server. Exact spellings only (Claude Code's `mcp__<server>__<tool>`, and the
   * plain separators others use), under this session's random server name, so a
   * call this misses is merely asked about twice -- the safe direction.
   */
  isOurs(title: string | null | undefined, name: string | null | undefined): boolean {
    return this.toolFrom(title) !== null || this.toolFrom(name) !== null;
  }

  /**
   * `isOurs`, and the call's arguments fit that tool's schema: the title alone
   * is the agent's (or the model's) words, so it is never enough by itself to
   * say yes to the agent on our behalf (safety review).
   */
  isOursCall(title: string | null | undefined, name: string | null | undefined, rawInput: unknown): boolean {
    const tool = this.toolFrom(title) ?? this.toolFrom(name);
    if (!tool) return false;
    const schema = this.gate.schemaOf(tool);
    return schema !== undefined && argProblems(schema, rawInput ?? {}).length === 0;
  }

  /** Which of our tools this names, whole: Claude titles one `lobstack-a1b2c3: remember`, with a space. */
  private toolFrom(v: string | null | undefined): string | null {
    const t = (v ?? '').trim().replace(/^mcp__/, '');
    if (!t.startsWith(this.name)) return null;
    const tool = /^(?:__|\/|\.|: ?)(.+)$/.exec(t.slice(this.name.length))?.[1];
    return tool !== undefined && this.toolNames().includes(tool) ? tool : null;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    await this.gate.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** One call through the gate (see `ToolGate.call`). */
  call(name: string, rawArgs: unknown): Promise<GateResult> {
    return this.gate.call(name, rawArgs);
  }

  /* ---------------- the socket ---------------- */

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    socket.setEncoding('utf8');
    let authed = false;
    let buf = '';
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.on('data', (d: string) => {
      buf += d;
      if (buf.length > 16 * 1024 * 1024) return socket.destroy();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let msg: { id?: number; token?: string; op?: string; name?: string; arguments?: unknown };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          return socket.destroy();
        }
        if (!authed) {
          // The first line is the token, or nothing is served.
          if (!sameSecret(String(msg.token ?? ''), this.token)) return socket.destroy();
          authed = true;
          continue;
        }
        void this.serve(msg).then((out) => {
          if (!socket.destroyed) socket.write(`${JSON.stringify({ id: msg.id, ...out })}\n`);
        });
      }
    });
  }

  private async serve(msg: { op?: string; name?: string; arguments?: unknown }): Promise<Record<string, unknown>> {
    if (msg.op === 'list') return { tools: this.gate.listTools() };
    if (msg.op === 'call') return { result: await this.gate.call(String(msg.name ?? ''), msg.arguments ?? {}) };
    return { result: { content: [{ type: 'text', text: 'Unknown request.' }], isError: true } };
  }
}

/** Two secrets compared in constant time; different lengths are simply different. */
export function sameSecret(given: string, want: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
