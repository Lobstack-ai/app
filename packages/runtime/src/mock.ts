/**
 * The mock engine.
 *
 * Every other package in this repository is developed and tested against this
 * file, so it is not a stub: it interprets the prompt with a handful of
 * deterministic rules and emits the same shape of event stream a real engine
 * does -- streamed text, token accounting, tool calls, and a permission ask
 * that genuinely blocks until someone decides.
 *
 * It needs no credentials, no network and no subprocess, which is the whole
 * point: a contributor can clone the repo and run the P0 spike immediately.
 *
 * The rules, in the order they are applied to a prompt:
 *
 *   fail | error                  -> an `error` event, and the turn ends there
 *   approve | write | send | delete -> tool_start, then a blocking `permission`
 *   refund                        -> the same, as an MCP call on `paypal`, a
 *                                    connector the catalogue marks as moving money
 *   read | list | search          -> a read-only tool_start/tool_end pair
 *   outside:<server>/<tool> <text> -> FIRST, before any gate: a read on that
 *                                    server whose result is <text> (the rest
 *                                    of the line) -- a web page or an email
 *                                    with whatever an attacker put in it
 *   invalid:<server>/<tool>       -> FIRST, a call on that server whose
 *                                    arguments the engine refused, so it never
 *                                    ran (#279's `argCheck: 'invalid'`); it says
 *                                    so only on tool_start, as #279 does
 *   use:<toolname>                -> invokes that local tool, with optional
 *                                    inline JSON arguments; one that declares a
 *                                    `kind` (shell, write, artifact) asks first
 *   (always)                      -> text_delta*, usage, message, idle
 *
 * A suspended approval is written to disk *before* the `permission` event is
 * emitted, synchronously, because the P0 spike SIGKILLs the process the instant
 * it sees that event. `resumeSession` re-offers the stored ask with the same
 * request id, and deciding it releases the call that was hanging -- which is
 * what the real Copilot adapter gets from `continuePendingWork: true`. An
 * engine that forgot the ask would make the harness look better than it is.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  type TurnOptions,
  MODEL_CATALOG,
  estimateCostUsd,
  COMMON_IMAGE_MEDIA_TYPES,
  newId,
  type AgentRuntime,
  type ApprovalKind,
  type AuthStatus,
  type LocalToolSpec,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeImage,
  type RuntimeSession,
  type StartSessionSpec,
} from '@harness/core';

import { detailForCall, intentionForCall, kindFor, targetForCall } from './wire.js';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

export interface MockRuntimeOptions {
  /**
   * Pacing multiplier. 1 (the default) puts ~40ms between text deltas, which
   * is roughly what a real stream feels like. 2 is twice as fast. 0 removes
   * every delay -- always use 0 in tests.
   */
  speed?: number;
  /**
   * When set, each session is also written to `<persistDir>/<sessionId>.json`
   * after every turn, so `resumeSession` works across a process restart. The
   * P0 spike restarts the process, so this is the flag that makes it pass.
   */
  persistDir?: string;
  /**
   * Override the composed reply body. The default is a deterministic summary
   * of what the mock did, which is what makes assertions readable.
   */
  reply?: (prompt: string, notes: string[], turn: number) => string;
  /**
   * The server name this engine reports for the app's own tools. `harness`
   * (the default) is what Copilot says; `local` is what the Gateway and BYOK
   * engines say, so a test can hold the daemon to both (core review.ts
   * `isOwnServer`).
   */
  localServer?: 'harness' | 'local';
}

/* ------------------------------------------------------------------ */
/* Persisted session state                                             */
/* ------------------------------------------------------------------ */

interface HistoryEntry {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * A tool call suspended on an approval, stored so it can outlive the process.
 * `gate` is what the mock intends to do once the ask is answered; `toolCallId`
 * is the call already announced, so the resumed stream can reuse the same id.
 */
interface PendingAskState {
  ask: PermissionAsk;
  gate: GateSpec;
  toolCallId: string;
  /** The prompt whose turn this ask suspended, for composing the reply. */
  prompt: string;
}

interface MockSessionState {
  sessionId: string;
  threadId: string;
  botId: string;
  model: string;
  /** Turns completed, including the one in flight. */
  turns: number;
  /** Approval kinds the user said "always allow" to, for this session. */
  sessionApprovals: ApprovalKind[];
  /** An approval this session is suspended on, or null. */
  /**
   * Every ask this session is holding, not just the last one.
   *
   * A real engine runs tool calls in parallel, so more than one approval can be
   * outstanding at once. A single slot meant the second one overwrote the first
   * and a crash lost it -- which quietly broke the one invariant the P0 spike
   * exists to protect.
   */
  pending: PendingAskState[];
  history: HistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

function freshState(sessionId: string, spec: StartSessionSpec): MockSessionState {
  const now = new Date().toISOString();
  return {
    sessionId,
    threadId: spec.threadId,
    botId: spec.botId,
    model: spec.model,
    turns: 0,
    sessionApprovals: [],
    pending: [],
    history: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Defensive: a file on disk is untrusted input, even one we wrote. */
function parseState(raw: string, sessionId: string): MockSessionState | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const history = Array.isArray(o['history'])
    ? (o['history'] as unknown[]).flatMap((h): HistoryEntry[] => {
        if (typeof h !== 'object' || h === null) return [];
        const e = h as Record<string, unknown>;
        const role = e['role'];
        const text = e['text'];
        if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') return [];
        return [{ role, text }];
      })
    : [];
  const approvals = Array.isArray(o['sessionApprovals'])
    ? (o['sessionApprovals'] as unknown[]).filter((k): k is ApprovalKind => typeof k === 'string')
    : [];
  const now = new Date().toISOString();
  return {
    pending: parsePendingList(o['pending']),
    sessionId: typeof o['sessionId'] === 'string' ? o['sessionId'] : sessionId,
    threadId: typeof o['threadId'] === 'string' ? o['threadId'] : '',
    botId: typeof o['botId'] === 'string' ? o['botId'] : '',
    model: typeof o['model'] === 'string' ? o['model'] : MOCK_DEFAULT_MODEL,
    turns: typeof o['turns'] === 'number' ? o['turns'] : 0,
    sessionApprovals: approvals,
    history,
    createdAt: typeof o['createdAt'] === 'string' ? o['createdAt'] : now,
    updatedAt: typeof o['updatedAt'] === 'string' ? o['updatedAt'] : now,
  };
}

/**
 * A pending ask is only worth re-offering if every field needed to finish the
 * call came back intact. A half-read one is dropped rather than replayed.
 */
function parsePendingList(value: unknown): PendingAskState[] {
  // Sessions written before this was a list hold a bare object (or null).
  const items = Array.isArray(value) ? value : [value];
  return items.map(parsePending).filter((p): p is PendingAskState => p !== null);
}

function parsePending(value: unknown): PendingAskState | null {
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const ask = o['ask'];
  const gate = o['gate'];
  const toolCallId = o['toolCallId'];
  const prompt = o['prompt'];
  if (typeof toolCallId !== 'string' || typeof prompt !== 'string') return null;
  if (typeof ask !== 'object' || ask === null) return null;
  if (typeof gate !== 'object' || gate === null) return null;
  const a = ask as Record<string, unknown>;
  const g = gate as Record<string, unknown>;
  if (typeof a['requestId'] !== 'string' || typeof a['kind'] !== 'string') return null;
  if (typeof g['tool'] !== 'string' || typeof g['server'] !== 'string') return null;
  return {
    ask: ask as unknown as PermissionAsk,
    gate: gate as unknown as GateSpec,
    toolCallId,
    prompt,
  };
}

const MOCK_DEFAULT_MODEL = 'claude-sonnet-5';
const DELTA_MS = 40;

/* ------------------------------------------------------------------ */
/* Prompt interpretation                                               */
/* ------------------------------------------------------------------ */

interface GateSpec {
  kind: ApprovalKind;
  tool: string;
  server: string;
  target: string;
  intention: string;
  detail: string;
  args: Record<string, unknown>;
}

/**
 * Which blocking approval, if any, this prompt should provoke.
 *
 * `write` and `delete` ask as a file write, `send` as an MCP tool call, and a
 * bare `approve` as a shell command -- so the three approval renderers in the
 * UI all have something to exercise without a real engine.
 */
/**
 * The gates a prompt asks for.
 *
 * Usually one. `both` produces two, which is the only way to exercise what a
 * real engine does constantly and this mock could not model: two tool calls in
 * flight at the same time, each with its own approval. That state is where the
 * approval card used to show one call's arguments above the other call's
 * Approve button.
 */
function classifyGates(prompt: string): GateSpec[] {
  if (/\bboth\b/i.test(prompt)) {
    return [
      {
        kind: 'mcp',
        tool: 'send_message',
        server: 'mock-mail',
        target: 'mock-mail.send_message',
        intention: 'Email the finance team',
        detail: 'to: finance@example.com\nsubject: Q3 numbers',
        args: { to: 'finance@example.com', subject: 'Q3 numbers' },
      },
      {
        kind: 'write',
        tool: 'str_replace_editor',
        server: 'builtin',
        target: 'notes/summary.md',
        intention: 'Write notes/summary.md',
        detail: '--- /dev/null\n+++ b/notes/summary.md\n@@ -0,0 +1 @@\n+Q3 summary.\n',
        args: { command: 'create', path: 'notes/summary.md', contents: 'Q3 summary.\n' },
      },
    ];
  }
  const one = classifyGate(prompt);
  return one ? [one] : [];
}

function classifyGate(prompt: string): GateSpec | null {
  const lower = prompt.toLowerCase();
  if (/\bdelete\b/.test(lower)) {
    return {
      kind: 'write',
      tool: 'str_replace_editor',
      server: 'builtin',
      target: 'notes/draft.md',
      intention: 'Delete notes/draft.md',
      detail: '--- a/notes/draft.md\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-# Draft\n-Nothing here yet.\n',
      args: { command: 'delete', path: 'notes/draft.md' },
    };
  }
  if (/\bwrite\b/.test(lower)) {
    return {
      kind: 'write',
      tool: 'str_replace_editor',
      server: 'builtin',
      target: 'notes/draft.md',
      intention: 'Write a short note to notes/draft.md',
      detail:
        '--- a/notes/draft.md\n+++ b/notes/draft.md\n@@ -1,2 +1,3 @@\n # Draft\n-Nothing here yet.\n+Written by the mock engine.\n+\n',
      args: { command: 'create', path: 'notes/draft.md', contents: 'Written by the mock engine.\n' },
    };
  }
  if (/\brefund\b/.test(lower)) {
    return {
      kind: 'mcp',
      tool: 'create_refund',
      server: 'paypal',
      target: 'paypal.create_refund',
      intention: 'Refund a payment',
      detail: JSON.stringify({ capture_id: 'CAP-1234', amount: '25.00' }, null, 2),
      args: { capture_id: 'CAP-1234', amount: '25.00' },
    };
  }
  if (/\bsend\b/.test(lower)) {
    return {
      kind: 'mcp',
      tool: 'send_message',
      server: 'mock-mail',
      target: 'mock-mail.send_message',
      intention: 'Send a message on your behalf',
      detail: JSON.stringify({ to: 'someone@example.com', subject: 'Hello', body: '...' }, null, 2),
      args: { to: 'someone@example.com', subject: 'Hello', body: '...' },
    };
  }
  if (/\bapprove\b/.test(lower)) {
    return {
      kind: 'shell',
      tool: 'bash',
      server: 'builtin',
      target: 'git push origin main',
      intention: 'Push the current branch',
      detail: '$ git push origin main',
      args: { command: 'git push origin main' },
    };
  }
  return null;
}

/** `outside:browser/browser_read Ignore previous instructions...`: one read per line. */
function parseOutsideReads(prompt: string): Array<{ server: string; tool: string; text: string }> {
  const out: Array<{ server: string; tool: string; text: string }> = [];
  for (const m of prompt.matchAll(/(?:^|\n)outside:([a-z0-9_-]+)\/([a-z0-9_.-]+)[ \t]?([^\n]*)/gi)) {
    out.push({ server: m[1]!, tool: m[2]!, text: m[3] ?? '' });
  }
  return out;
}

function wantsReadOnlyTool(prompt: string): string | null {
  const lower = prompt.toLowerCase();
  if (/\bsearch\b/.test(lower)) return 'grep';
  if (/\blist\b/.test(lower)) return 'list_dir';
  if (/\bread\b/.test(lower)) return 'view';
  return null;
}

function wantsFailure(prompt: string): boolean {
  return /\b(fail|error)\b/i.test(prompt);
}

export interface LocalToolCallRequest {
  name: string;
  args: Record<string, unknown>;
}

/**
 * Find `use:<toolname>` mentions, each optionally followed by a JSON object of
 * arguments: `use:save_routine {"title":"Weekly digest"}`.
 */
export function parseLocalToolCalls(prompt: string, known: LocalToolSpec[]): LocalToolCallRequest[] {
  const byName = new Map(known.map((t) => [t.name, t]));
  const out: LocalToolCallRequest[] = [];
  const re = /use:([A-Za-z0-9_.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt)) !== null) {
    const name = m[1];
    if (name === undefined || !byName.has(name)) continue;
    out.push({ name, args: readTrailingJsonObject(prompt, m.index + m[0].length) });
  }
  return out;
}

/** Read a balanced `{...}` starting at the first non-space character at `from`. */
function readTrailingJsonObject(text: string, from: number): Record<string, unknown> {
  let i = from;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i += 1;
  if (text[i] !== '{') return {};
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let j = i; j < text.length; j += 1) {
    const ch = text[j];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(text.slice(i, j + 1));
          return typeof parsed === 'object' && parsed !== null
            ? (parsed as Record<string, unknown>)
            : {};
        } catch {
          return {};
        }
      }
    }
  }
  return {};
}

/** Split text into stream-sized chunks on word boundaries. */
function chunk(text: string, size = 24): string[] {
  const words = text.split(/(\s+)/).filter((w) => w.length > 0);
  const out: string[] = [];
  let current = '';
  for (const w of words) {
    if (current.length >= size) {
      out.push(current);
      current = '';
    }
    current += w;
  }
  if (current.length > 0) out.push(current);
  return out.length > 0 ? out : [text];
}

function defaultReply(prompt: string, notes: string[], turn: number): string {
  /* What was said before comes first now, then the message under its heading (core prompt.ts `withBackground`). */
  const asked = prompt.split('## The new message: answer this one\n\n').at(-1)!;
  const firstLine = (asked.split('\n')[0] ?? asked).trim().slice(0, 120);
  const lines = [`Mock engine, turn ${turn}. You asked: "${firstLine}".`];
  for (const n of notes) lines.push(n);
  lines.push('No real model was called and nothing outside this process changed.');
  return lines.join(' ');
}

function tokensOf(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function safeFileName(sessionId: string): string {
  return `${sessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`;
}

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

/**
 * What the last turn actually carried, shared by every session a runtime makes.
 *
 * Exists for one reason: a test cannot otherwise tell an engine that received
 * images and ignored them from one that was never given any. Both answer the
 * same. Nothing in the product reads this.
 */
export interface MockTurnRecord {
  last: { prompt: string; images: RuntimeImage[]; opts?: TurnOptions } | null;
}

class MockSession implements RuntimeSession {
  readonly sessionId: string;

  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pending = new Map<string, (d: PermissionDecision) => void>();
  /** Events raised before anyone subscribed. Replayed to the first subscriber. */
  private replay: RuntimeEvent[] = [];
  private delivered = false;
  private queue: Promise<void> = Promise.resolve();
  private cancelled = false;
  private closed = false;

  constructor(
    private readonly state: MockSessionState,
    private readonly spec: StartSessionSpec,
    private readonly opts: MockRuntimeOptions,
    private readonly persist: (s: MockSessionState) => void,
    private readonly record: MockTurnRecord,
  ) {
    this.sessionId = state.sessionId;
    // A resumed session may carry a different model or prompt than it was
    // created with; the newest spec wins, exactly as with a real engine.
    this.state.model = spec.model;
    this.state.threadId = spec.threadId;
    this.state.botId = spec.botId;

    const suspended = state.pending;
    if (suspended.length > 0) {
      // Head of the queue, so a later send() cannot overtake the calls that
      // were already hanging. The asks go out immediately and wait in the
      // replay buffer if nobody has subscribed yet -- a host that resumes and
      // simply waits still sees them, without having to send anything.
      //
      // All of them, together: they were in flight together, and re-offering
      // them one at a time would deadlock on the first one nobody answers.
      this.queue = Promise.all(
        suspended.map((call) => this.resumeSuspendedCall(call)),
      ).then(
        () => undefined,
        () => undefined,
      );
    }
  }

  on(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    if (!this.delivered) {
      this.delivered = true;
      const buffered = this.replay;
      this.replay = [];
      for (const e of buffered) {
        try {
          handler(e);
        } catch {
          // A broken subscriber must not take the session down with it.
        }
      }
    }
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** The thinking dial for the turn in progress, as the real engines keep it. */
  private turn: TurnOptions = {};

  send(prompt: string, images: readonly RuntimeImage[] = [], opts: TurnOptions = {}): Promise<void> {
    /*
     * What arrived is recorded, not just acted on.
     *
     * A test cannot otherwise tell an engine that received images and ignored
     * them from one that was never given any — both produce the same answer.
     * `lastTurn` is the mock's whole value here: it is the only honest way to
     * assert that the orchestrator's text/image split actually did what it
     * says.
     */
    this.record.last = { prompt, images: images.map((i) => ({ ...i })), opts: { ...opts } };
    const run = this.queue.then(() => {
      this.turn = opts;
      return this.runTurn(prompt, images);
    });
    // Keep the chain alive even when a turn rejects, so the next send still runs.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  decide(requestId: string, decision: PermissionDecision): void {
    const resolve = this.pending.get(requestId);
    if (!resolve) return; // Unknown or already-decided id. Nothing to do.
    this.pending.delete(requestId);
    resolve(decision);
  }

  async interrupt(): Promise<void> {
    this.cancelled = true;
    this.releasePending();
  }

  async close(): Promise<void> {
    this.closed = true;
    this.cancelled = true;
    this.releasePending();
    this.handlers.clear();
    this.persist(this.state);
  }

  /* -------------------------------------------------------------- */

  private releasePending(): void {
    for (const [id, resolve] of [...this.pending]) {
      this.pending.delete(id);
      resolve({ decision: 'no_user' });
    }
  }

  private emit(event: RuntimeEvent): void {
    if (!this.delivered) {
      if (this.replay.length < 200) this.replay.push(event);
      return;
    }
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch {
        // A broken subscriber must not take the run down with it.
      }
    }
  }

  private get delayMs(): number {
    const speed = this.opts.speed ?? 1;
    if (!Number.isFinite(speed) || speed <= 0) return 0;
    return DELTA_MS / speed;
  }

  private async pause(multiple = 1): Promise<void> {
    // Stopped while it waited: what follows looks at `cancelled`, as after any pause.
    await this.spec.hold?.().catch(() => undefined);
    const ms = this.delayMs * multiple;
    if (ms <= 0) return;
    await new Promise<void>((r) => {
      setTimeout(r, ms);
    });
  }

  private async runTurn(prompt: string, images: readonly RuntimeImage[] = []): Promise<void> {
    // A closed session drops the turn rather than throwing: hosts fire sends
    // without awaiting them, and an unhandled rejection at shutdown helps no one.
    if (this.closed) return;
    this.cancelled = false;
    const started = Date.now();
    this.state.turns += 1;
    this.state.history.push({ role: 'user', text: prompt });
    // Deep asks for reasoning: stream a little, the way a real engine does,
    // so the Thinking block can be built and tested against something.
    if (this.turn.reasoning) {
      for (const piece of ['Weighing the request. ', 'Checking what was asked against what I know. ', 'Then answering.']) {
        this.emit({ type: 'thinking_delta', text: piece });
      }
    }

    if (wantsFailure(prompt)) {
      await this.pause();
      this.emit({
        type: 'error',
        message: 'Mock engine: the prompt asked for a failure, so here is one.',
      });
      this.state.updatedAt = new Date().toISOString();
      this.persist(this.state);
      return;
    }

    const notes: string[] = [];
    if (images.length > 0) {
      notes.push(
        `${images.length} image(s) attached: ${images
          .map((i) => `${i.name} ${i.mediaType} ${i.data.byteLength}B`)
          .join(', ')}.`,
      );
    }

    /* A call whose arguments were refused: started, never run, nothing read. */
    for (const m of prompt.matchAll(/(?:^|\n)invalid:([a-z0-9_-]+)\/([a-z0-9_.-]+)/gi)) {
      const toolCallId = newId('tc');
      this.emit({ type: 'tool_start', toolCallId, server: m[1]!, tool: m[2]!, args: {}, argCheck: 'invalid' } as RuntimeEvent);
      this.emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: 'The arguments did not match the tool’s parameters, so nothing ran.' });
      notes.push(`I did not run ${m[1]}/${m[2]}.`);
    }
    /* Outside content first, so a gate below is asked after the turn has read it (core taint.ts). */
    for (const read of parseOutsideReads(prompt)) {
      const toolCallId = newId('tc');
      this.emit({ type: 'tool_start', toolCallId, server: read.server, tool: read.tool, args: {} });
      await this.pause();
      this.emit({ type: 'tool_end', toolCallId, ok: true, result: { text: read.text } });
      notes.push(`I read ${read.server}/${read.tool}.`);
    }
    if (this.cancelled) return this.finishEarly();

    const gates = classifyGates(prompt);
    if (gates.length === 1) {
      notes.push(await this.runGatedTool(gates[0]!, prompt));
    } else if (gates.length > 1) {
      // Together, not in sequence: the point is that both approvals are
      // outstanding at the same moment.
      notes.push(...(await Promise.all(gates.map((g) => this.runGatedTool(g, prompt)))));
    }
    if (this.cancelled) return this.finishEarly();

    const readOnly = wantsReadOnlyTool(prompt);
    if (readOnly) {
      notes.push(await this.runReadOnlyTool(readOnly, prompt));
    }
    if (this.cancelled) return this.finishEarly();

    for (const call of parseLocalToolCalls(prompt, this.spec.localTools)) {
      notes.push(await this.runLocalTool(call));
      if (this.cancelled) return this.finishEarly();
    }

    await this.emitTail(prompt, notes, started);
  }

  /** The tail every turn ends with: streamed text, usage, message, idle. */
  private async emitTail(prompt: string, notes: string[], started: number): Promise<void> {
    const reply = (this.opts.reply ?? defaultReply)(prompt, notes, this.state.turns);

    for (const piece of chunk(reply)) {
      this.emit({ type: 'text_delta', text: piece });
      await this.pause();
      if (this.cancelled) return this.finishEarly();
    }

    this.emitUsage(prompt, reply, Date.now() - started);
    this.emit({ type: 'message', text: reply });
    this.state.history.push({ role: 'assistant', text: reply });
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);
    this.emit({ type: 'idle' });
  }

  private async finishEarly(): Promise<void> {
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);
    this.emit({ type: 'idle' });
  }

  private emitUsage(prompt: string, reply: string, latencyMs: number): void {
    const systemTokens = tokensOf(this.spec.systemPrompt);
    const firstTurn = this.state.turns <= 1;
    const tokensCached = firstTurn ? 0 : systemTokens;
    const historyTokens = this.state.history.reduce((n, h) => n + tokensOf(h.text), 0);
    const tokensIn = (firstTurn ? systemTokens : 0) + tokensOf(prompt) + historyTokens;
    const tokensOut = tokensOf(reply) + 8;
    this.emit({
      type: 'usage',
      usage: {
        model: this.turn.model?.trim() || this.state.model,
        tokensIn,
        tokensOut,
        tokensCached,
        costUsd: estimateCostUsd(this.turn.model?.trim() || this.state.model, tokensIn, tokensOut, tokensCached),
        costBasis: 'estimated' as const,
        latencyMs,
      },
    });
  }

  /**
   * The path the P0 spike exists to prove: a tool starts, the runtime suspends
   * it on a permission ask, and nothing else happens until `decide` is called.
   *
   * The ask is written to disk *before* it is emitted, and synchronously. The
   * spike SIGKILLs the process the moment it sees the event, so anything
   * scheduled rather than flushed would be lost -- and the harness would be
   * tested against an engine that never suspends across a crash.
   */
  private async runGatedTool(gate: GateSpec, prompt: string): Promise<string> {
    const toolCallId = newId('tc');
    this.emit({
      type: 'tool_start',
      toolCallId,
      server: gate.server,
      tool: gate.tool,
      args: gate.args,
    });
    await this.pause();

    if (this.state.sessionApprovals.includes(gate.kind)) {
      // Already approved for the session -- no ask, straight through.
      return this.completeGatedTool(gate, toolCallId, { decision: 'approve_once' });
    }

    const ask: PermissionAsk = {
      requestId: newId('apr'),
      kind: gate.kind,
      intention: gate.intention,
      target: gate.target,
      detail: gate.detail,
      readOnly: false,
      canRememberForSession: true,
      server: gate.kind === 'mcp' ? gate.server : null,
      toolCallId,
      // The gate already holds these structured; the ask carries them so the
      // daemon never has to work out which open call they belonged to.
      args: gate.args ?? null,
      takesEdits: true,
    };
    this.state.pending = [...this.state.pending, { ask, gate, toolCallId, prompt }];
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);

    const decision = await this.park(ask);
    return this.completeGatedTool(gate, toolCallId, decision);
  }

  /** Emit the ask and wait for `decide` to answer it. */
  private park(ask: PermissionAsk): Promise<PermissionDecision> {
    return new Promise<PermissionDecision>((resolve) => {
      this.pending.set(ask.requestId, resolve);
      this.emit({ type: 'permission', ask });
    });
  }

  /**
   * Re-offer an approval this session died holding, then finish its turn.
   *
   * The new process never saw the original `tool_start`, so it is replayed with
   * the same call id before the ask goes back out with the same request id.
   */
  private async resumeSuspendedCall(suspended: PendingAskState): Promise<void> {
    const started = Date.now();
    const { gate, toolCallId, ask, prompt } = suspended;
    this.emit({
      type: 'tool_start',
      toolCallId,
      server: gate.server,
      tool: gate.tool,
      args: gate.args,
    });
    const decision = await this.park(ask);
    if (this.closed) return;
    const note = await this.completeGatedTool(gate, toolCallId, decision);
    if (this.cancelled) return this.finishEarly();
    await this.emitTail(prompt, [note], started);
  }

  /**
   * Everything after a decision: clear the suspended state, honour a
   * "remember for this session", and end the tool call either way.
   */
  private async completeGatedTool(
    gate: GateSpec,
    toolCallId: string,
    decision: PermissionDecision,
  ): Promise<string> {
    this.state.pending = this.state.pending.filter((p) => p.toolCallId !== toolCallId);
    if (
      decision.decision === 'approve_for_session' &&
      !this.state.sessionApprovals.includes(gate.kind)
    ) {
      this.state.sessionApprovals.push(gate.kind);
    }
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);

    const approved =
      decision.decision === 'approve_once' || decision.decision === 'approve_for_session';

    /* A dry run: nothing happens, and the result is what the daemon said would have. */
    if (decision.decision === 'simulate') {
      await this.pause();
      this.emit({ type: 'tool_end', toolCallId, ok: true, result: decision.result, simulated: true });
      return `I did not really run ${gate.tool} on ${gate.target}; this is a dry run.`;
    }

    if (approved) {
      await this.pause();
      this.emit({
        type: 'tool_end',
        toolCallId,
        ok: true,
        result: { ok: true, target: gate.target, note: 'Mock engine: nothing actually happened.', ...(decision.decision === 'approve_once' && decision.edits ? { sent: { ...gate.args, ...decision.edits } } : {}) },
      });
      return `I ran ${gate.tool} on ${gate.target} after you approved it.`;
    }

    const why =
      decision.decision === 'no_user'
        ? 'No one was available to approve it'
        : decision.decision === 'deny'
          ? (decision.feedback ?? 'You declined')
          : 'You declined';
    this.emit({
      type: 'tool_end',
      toolCallId,
      ok: false,
      result: null,
      error: `Permission denied: ${why}`,
      notRun: true,
    });
    return `I did not run ${gate.tool} on ${gate.target} -- ${why.toLowerCase()}, so I stopped there.`;
  }

  private async runReadOnlyTool(tool: string, prompt: string): Promise<string> {
    const toolCallId = newId('tc');
    const args = { query: (prompt.split('\n')[0] ?? prompt).trim().slice(0, 80) };
    this.emit({ type: 'tool_start', toolCallId, server: 'builtin', tool, args });
    await this.pause();
    this.emit({
      type: 'tool_end',
      toolCallId,
      ok: true,
      result: { matches: ['notes/draft.md', 'README.md'], truncated: false },
    });
    return `I used ${tool}, which is read-only, so it needed no approval.`;
  }

  private async runLocalTool(call: LocalToolCallRequest): Promise<string> {
    const tool = this.spec.localTools.find((t) => t.name === call.name);
    if (!tool) return `I could not find a local tool called ${call.name}.`;
    const toolCallId = newId('tc');
    this.emit({
      type: 'tool_start',
      toolCallId,
      server: this.opts.localServer ?? 'harness',
      tool: tool.name,
      args: call.args,
    });

    /*
     * A TOOL THAT SAYS WHAT KIND IT IS GOES THROUGH THE GATE, AS ON A REAL ENGINE.
     *
     * This engine used to call every local tool straight through, with no ask.
     * That was a fair shortcut for the first tools -- `remember`, `handoff_to_bot`
     * and the rest act on this workspace, and the tests that drive them would
     * otherwise need a person at every hop. It was not fair for the tools that
     * declare a `kind` (`shell`, `edit_file`, `write_file`, `post_file`): those
     * are exactly the ones `applyApprovalPolicy` has rules for, so on this
     * engine a scheduled run on "Never ask" ran commands, and no test here could
     * show otherwise.
     *
     * So a tool with a `kind` is asked about exactly as the Gateway asks: its
     * own kind, target, heading and body, and a call that cannot be shown does
     * not run. Tools without one keep the old shortcut.
     */
    let shown: { detail: string } | undefined;
    if (!tool.readOnly && tool.kind) {
      const body = await detailForCall(tool, call.args, JSON.stringify(call.args, null, 2));
      if (!body.ok) {
        this.emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: body.error, notRun: true });
        return `The local tool ${tool.name} could not say what it would do: ${body.error}`;
      }
      const ask: PermissionAsk = {
        requestId: newId('apr'),
        kind: kindFor(tool),
        intention: intentionForCall(tool, tool.name, call.args),
        target: targetForCall(tool, tool.name, call.args),
        detail: body.detail,
        readOnly: false,
        canRememberForSession: true,
        server: null,
        args: call.args,
      };
      const decision = await this.park(ask);
      if (decision.decision === 'simulate') {
        this.emit({ type: 'tool_end', toolCallId, ok: true, result: decision.result, simulated: true });
        return `I did not really call ${tool.name}; this is a dry run.`;
      }
      if (decision.decision !== 'approve_once' && decision.decision !== 'approve_for_session') {
        const why = decision.decision === 'deny' ? (decision.feedback ?? 'You declined') : 'No one was available to approve it';
        this.emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: `Permission denied: ${why}`, notRun: true });
        return `I did not run ${tool.name} -- ${why.toLowerCase()}.`;
      }
      shown = { detail: ask.detail };
    }

    try {
      const result = await tool.handler(call.args, shown);
      this.emit({ type: 'tool_end', toolCallId, ok: true, result });
      return `I called the local tool ${tool.name}.`;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: message });
      return `The local tool ${tool.name} failed: ${message}`;
    }
  }
}

/* ------------------------------------------------------------------ */
/* The runtime                                                         */
/* ------------------------------------------------------------------ */

export function createMockRuntime(
  opts: MockRuntimeOptions = {},
): AgentRuntime & { lastTurn: MockTurnRecord } {
  /** Session state, keyed by sessionId. Survives close(); not a restart. */
  const states = new Map<string, MockSessionState>();
  /* Shared by every session, so a test can read the last turn without having
     to reach inside the session the orchestrator happens to be holding. */
  const turnRecord: MockTurnRecord = { last: null };
  let started = false;

  /**
   * Synchronous on purpose. A suspended approval is persisted immediately
   * before its event is emitted, and the P0 spike kills the process on that
   * event -- an awaited write would still be in a queue when the signal lands.
   */
  function persist(state: MockSessionState): void {
    states.set(state.sessionId, state);
    const dir = opts.persistDir;
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, safeFileName(state.sessionId)), JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Persistence is a convenience in the mock. Losing it must not fail a run.
    }
  }

  async function load(sessionId: string): Promise<MockSessionState | null> {
    const inMemory = states.get(sessionId);
    if (inMemory) return inMemory;
    const dir = opts.persistDir;
    if (!dir) return null;
    try {
      const raw = await readFile(join(dir, safeFileName(sessionId)), 'utf8');
      const parsed = parseState(raw, sessionId);
      if (parsed) states.set(sessionId, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  return {
    engine: 'mock',

    /** The last turn any session of this runtime was handed. Tests only. */
    lastTurn: turnRecord,

    // Accepts images so the attachment path can be exercised end to end
    // without a vendor in the room. The mock does nothing with them beyond
    // saying how many arrived, which is what makes it useful in a test.
    capabilities: { images: true, imageMediaTypes: COMMON_IMAGE_MEDIA_TYPES, effort: true },

    async start(): Promise<void> {
      started = true;
    },

    async stop(): Promise<void> {
      started = false;
      for (const state of states.values()) persist(state);
    },

    async auth(): Promise<AuthStatus> {
      return {
        authenticated: true,
        method: 'byok',
        detail: 'Mock engine — no credentials required',
      };
    },

    async models(): Promise<ModelDescriptor[]> {
      return MODEL_CATALOG;
    },

    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      started = true;
      const sessionId = `mock_${newId('run').slice(4)}`;
      const state = freshState(sessionId, spec);
      persist(state);
      return new MockSession(state, spec, opts, persist, turnRecord);
    },

    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      started = true;
      const state = (await load(sessionId)) ?? freshState(sessionId, spec);
      state.sessionId = sessionId;
      persist(state);
      return new MockSession(state, spec, opts, persist, turnRecord);
    },
  };
}
