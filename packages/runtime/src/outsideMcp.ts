/**
 * The engine behind "Use this agent from another app".
 *
 * An agent running outside the app -- Claude Code, Codex or OpenClaw in a
 * terminal, Cursor -- uses ONE Lobstack agent's tools and connectors through a
 * loopback MCP door (server outsideMcp.ts). Each stretch of its work is a run
 * of that agent like any other: the orchestrator builds the session exactly as
 * for any engine (the agent's tools, its connectors, its memory, its approval
 * rules), records every call as a step with a receipt, and puts every call that
 * changes something on the agent's approval card. This file is the engine that
 * session runs on, and it calls no model: the outside app is the model.
 *
 * HOW A RUN AND A CONNECTION MEET
 *
 * The door starts a run with this engine's model id and offers its connection
 * (an `OutsideLink`) to the hub under the run's id. The session's turn claims
 * it through `StartSessionSpec.runId`, then serves the link's `tools/list` and
 * `tools/call` through the same `ToolGate` the in-app outside agents use
 * (acpTools.ts): schema check, a `permission` event for anything not read-only
 * (or a read a stricter rule covers), the tool's own handler on a yes, nothing
 * on a no, and a labelled result. The turn ends when the outside app goes, when
 * the person presses Stop, or after a quiet spell; the next call then starts a
 * new run in the same conversation.
 *
 * WHAT THIS ENGINE NEVER DOES
 *
 * It never answers a `permission` itself (except to refuse when nobody answers
 * within an hour, or the run is gone), never hands the outside app a
 * connector's credentials (connectors run here, through `McpPool`), and never
 * calls a tool the session was not built with.
 */

import { randomBytes } from 'node:crypto';

import {
  OUTSIDE_APP_PREFIX,
  type AgentRuntime,
  type AuthStatus,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeCapabilities,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeSession,
  type StartSessionSpec,
} from '@harness/core';

import { ToolGate, type GateResult } from './acpTools.js';

/** What a link is served with while a session holds it. */
export interface LinkServer {
  list(): Array<Record<string, unknown>>;
  call(name: string, args: unknown): Promise<GateResult>;
}

/**
 * One outside app's connection, as the door hands it over. The door owns the
 * socket; the engine only serves it, and may end it (Stop).
 */
export interface OutsideLink {
  /** The app's name in words ("Claude Code"), from MCP clientInfo. */
  readonly client: string;
  /** Serve requests with this until detached. Requests that arrive before wait. */
  attach(server: LinkServer): void;
  detach(server: LinkServer): void;
  /** Resolves when the outside app is gone. */
  readonly ended: Promise<void>;
  isEnded(): boolean;
  /** When the last request arrived, and how many are still being answered. */
  lastActivity(): number;
  inFlight(): number;
  /** Close the connection with a reason the outside app is shown. */
  end(reason: string): void;
}

/**
 * Where the door leaves a run's connection for the session that serves the
 * run. One per daemon; shared by the door and this engine.
 */
export class OutsideLinkHub {
  private readonly links = new Map<string, OutsideLink>();
  private readonly waiting = new Map<string, Array<(l: OutsideLink) => void>>();

  offer(runId: string, link: OutsideLink): void {
    this.links.set(runId, link);
    const ws = this.waiting.get(runId) ?? [];
    this.waiting.delete(runId);
    for (const w of ws) w(link);
    void link.ended.then(() => {
      if (this.links.get(runId) === link) this.links.delete(runId);
    });
  }

  withdraw(runId: string): void {
    this.links.delete(runId);
  }

  /** The run's connection, waiting up to `timeoutMs` for the door to offer it. */
  take(runId: string, timeoutMs: number): Promise<OutsideLink | null> {
    const have = this.links.get(runId);
    if (have) return Promise.resolve(have);
    return new Promise((resolve) => {
      const list = this.waiting.get(runId) ?? [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const got = (l: OutsideLink): void => {
        clearTimeout(timer);
        resolve(l);
      };
      list.push(got);
      this.waiting.set(runId, list);
      timer = setTimeout(() => {
        const now = this.waiting.get(runId)?.filter((w) => w !== got) ?? [];
        if (now.length) this.waiting.set(runId, now);
        else this.waiting.delete(runId);
        resolve(null);
      }, timeoutMs);
      timer.unref?.();
    });
  }
}

export interface OutsideAppEngineOpts {
  hub: OutsideLinkHub;
  /** A turn with nothing asked of it for this long ends; the next call starts a new run. Default 15 minutes. */
  idleMs?: number;
  /** An approval nobody answers is refused after this long. Default one hour, as for outside agents in the app. */
  permissionTimeoutMs?: number;
  /** How long a turn waits for the door to offer its connection. Default 10 s. */
  claimTimeoutMs?: number;
}

const CAPABILITIES: RuntimeCapabilities = { images: false, imageMediaTypes: [], effort: false };

export function createOutsideAppRuntime(opts: OutsideAppEngineOpts): AgentRuntime {
  const sessions = new Set<OutsideAppSession>();
  return {
    /* The outside-agents family: Lobstack does not bill it, and nothing reads a route's engine name but logs. */
    engine: 'acp',
    capabilities: CAPABILITIES,
    capabilitiesFor: () => CAPABILITIES,
    async start() {},
    async stop() {
      await Promise.all([...sessions].map((s) => s.close()));
    },
    async auth(): Promise<AuthStatus> {
      return { authenticated: true, method: 'none', detail: 'An app outside Lobstack, on its own account.' };
    },
    /* Never in a picker: a run asks for it by name (core OUTSIDE_APP_MODEL). */
    async models(): Promise<ModelDescriptor[]> {
      return [];
    },
    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      const s = new OutsideAppSession(spec, opts, (x) => sessions.delete(x));
      sessions.add(s);
      return s;
    },
    /* Nothing of the outside app's conversation is ours to keep: a resume is a fresh session under the same id. */
    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const s = new OutsideAppSession(spec, opts, (x) => sessions.delete(x), sessionId);
      sessions.add(s);
      return s;
    },
  };
}

/** True for the engine's model id. */
export function isOutsideAppModel(model: string | null | undefined): boolean {
  return typeof model === 'string' && model.startsWith(OUTSIDE_APP_PREFIX);
}

class OutsideAppSession implements RuntimeSession {
  readonly sessionId: string;
  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pending = new Map<string, (d: PermissionDecision | null) => void>();
  private gate: ToolGate | null = null;
  private stopTurn: ((why: TurnEnd) => void) | null = null;
  private closed = false;
  /** The outside app this session's current turn serves, as its cards name it. */
  private client = 'An outside app';
  /** Runs this session has served a turn for: a second turn in one run (a self-check) has no connection left to serve. */
  private readonly served = new Set<string>();

  constructor(
    private readonly spec: StartSessionSpec,
    private readonly opts: OutsideAppEngineOpts,
    private readonly onClosed: (s: OutsideAppSession) => void,
    sessionId?: string,
  ) {
    this.sessionId = sessionId ?? `oa_${randomBytes(8).toString('hex')}`;
  }

  on(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  private emit(e: RuntimeEvent): void {
    for (const h of [...this.handlers]) h(e);
  }

  async send(): Promise<void> {
    const runId = this.spec.runId?.() ?? null;
    if (!runId || this.closed) return;
    const link = await this.opts.hub.take(runId, this.opts.claimTimeoutMs ?? 10_000);
    /* No connection, or it already went: a second turn in the same run (a self-check, a setup yes) has nothing to serve. */
    if (!link || link.isEnded()) {
      if (!this.served.has(runId) && !link) this.emit({ type: 'message', text: 'The outside app was gone before Lobstack could serve it.' });
      return;
    }
    const firstTurn = !this.served.has(runId);
    this.served.add(runId);
    this.client = link.client;
    this.gate ??= await ToolGate.open(
      { spec: this.spec, emit: (e) => this.emit(e), ask: (a) => this.ask(a, this.client) },
      'outside',
    );
    const gate = this.gate;
    let calls = 0;
    const server: LinkServer = {
      list: () => gate.listTools(),
      call: async (name, args) => {
        calls += 1;
        return gate.call(name, args);
      },
    };

    const idleMs = this.opts.idleMs ?? 15 * 60_000;
    const why = await new Promise<TurnEnd>((resolve) => {
      let done = false;
      const finish = (w: TurnEnd): void => {
        if (done) return;
        done = true;
        clearInterval(tick);
        resolve(w);
      };
      this.stopTurn = finish;
      const tick = setInterval(() => {
        if (link.inFlight() === 0 && this.pending.size === 0 && Date.now() - link.lastActivity() >= idleMs) finish('idle');
      }, Math.max(10, Math.min(idleMs, 5_000)));
      tick.unref?.();
      void link.ended.then(() => finish('gone'));
      link.attach(server);
    });
    this.stopTurn = null;
    link.detach(server);
    this.releasePending('The run ended.');

    if (why === 'stopped') link.end('Stopped in Lobstack. The next call starts a new run.');
    /* Closed under a live run (a setup yes reopens the session): the new session picks the connection up and says the rest. */
    if (why === 'closed') return;
    const count = `${calls} tool call${calls === 1 ? '' : 's'}`;
    const end =
      why === 'gone'
        ? `${link.client} disconnected.`
        : why === 'idle'
          ? `Nothing was asked for ${Math.round(idleMs / 60_000)} minutes, so this run ended. The next call starts a new one.`
          : 'Stopped here.';
    const lead = firstTurn ? `**${link.client}** worked here from outside Lobstack: ${count}.` : `${count} more.`;
    this.emit({ type: 'message', text: `${lead} ${end}` });
    this.emit({ type: 'idle' });
  }

  /**
   * An ask, put to the daemon like any engine's, with the outside app named
   * at the front of what the card says. A timeout or a closed session is a no.
   */
  private ask(ask: PermissionAsk, client: string): Promise<PermissionDecision | null> {
    const named: PermissionAsk = { ...ask, intention: `${client}: ${ask.intention}` };
    return new Promise((resolve) => {
      if (this.closed) return resolve(null);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (d: PermissionDecision | null): void => {
        if (!this.pending.has(ask.requestId)) return;
        this.pending.delete(ask.requestId);
        clearTimeout(timer);
        resolve(d);
      };
      this.pending.set(ask.requestId, settle);
      const ms = this.opts.permissionTimeoutMs ?? 60 * 60_000;
      timer = setTimeout(() => settle({ decision: 'deny', feedback: `Nobody answered within ${Math.round(ms / 60_000)} minutes, so it was refused.` }), ms);
      timer.unref?.();
      // Registered before it is emitted: the daemon may decide at once, inside emit (a rule, "Never ask").
      this.emit({ type: 'permission', ask: named });
    });
  }

  decide(requestId: string, decision: PermissionDecision): void {
    this.pending.get(requestId)?.(decision);
  }

  private releasePending(reason: string): void {
    for (const settle of [...this.pending.values()]) settle({ decision: 'deny', feedback: reason });
  }

  async interrupt(): Promise<void> {
    this.releasePending('Stopped in Lobstack.');
    this.stopTurn?.('stopped');
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.releasePending('The session was closed.');
    this.stopTurn?.('closed');
    await this.gate?.close();
    this.gate = null;
    this.onClosed(this);
  }
}

type TurnEnd = 'gone' | 'idle' | 'stopped' | 'closed';
