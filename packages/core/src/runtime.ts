/**
 * The AgentRuntime interface.
 *
 * This is the most important file in the repository, and it exists for one
 * reason: no vendor type may leak above this line. The daemon, the store and
 * the UI know about `AgentRuntime`; they do not know that GitHub Copilot
 * exists. Swapping the engine -- to a BYOK Anthropic or OpenAI key, to a local
 * model, to whatever comes next -- is then an adapter, not a rewrite.
 *
 * Written before any SDK import, deliberately.
 */

// `BaselineReason` and `CostBasis` live in domain.ts -- they are persisted, and
// this file may not be imported from there without a cycle.
import type { ApprovalKind, BaselineReason, CostBasis, Id } from './domain.js';

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

/**
 * `gateway` is a third engine, not a replacement. Copilot keeps its own
 * subscription and its own server-side sessions; the gateway is stateless HTTP
 * that hands back a priced receipt. The user picks.
 */
export type RuntimeEngine = 'copilot' | 'mock' | 'gateway';

export interface McpServerSpec {
  /** Stable name; becomes the `server` field on a tool call. */
  name: string;
  transport: 'stdio' | 'http';
  /** stdio */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** http */
  url?: string;
  headers?: Record<string, string>;
  /** Restrict to these tool names. Undefined means all. */
  tools?: string[];
}

/**
 * A tool the harness itself implements, exposed to the agent.
 * These are how a bot hands off, saves a routine, or writes to its own memory.
 */
export interface LocalToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  /** True when the tool cannot change anything, so it never needs approval. */
  readOnly: boolean;
  handler: (args: unknown) => Promise<unknown>;
}

export interface StartSessionSpec {
  /** Our thread id. Carried through for correlation only. */
  threadId: Id;
  botId: Id;
  /** Fully composed: base prompt + bot profile + workspace knowledge. */
  systemPrompt: string;
  model: string;
  mcpServers: McpServerSpec[];
  localTools: LocalToolSpec[];
  /** Absolute path the agent may treat as its working directory. */
  workingDirectory?: string;
}

/* ------------------------------------------------------------------ */
/* Permission requests                                                 */
/* ------------------------------------------------------------------ */

/**
 * A tool call the runtime has suspended, waiting on a decision.
 *
 * Normalised out of the vendor's discriminated union so the UI renders one
 * shape. `detail` is already pretty-printed -- a unified diff for a write, the
 * command text for a shell call, a JSON argument dump for an MCP tool.
 */
export interface PermissionAsk {
  /** Opaque runtime request id. Pass back verbatim to resolve. */
  requestId: string;
  kind: ApprovalKind;
  /** Human-readable statement of intent, from the model. */
  intention: string;
  /** The thing being acted on: a tool name, a file path, a command. */
  target: string;
  detail: string;
  /** The runtime's own read-only determination. Never guessed from the name. */
  readOnly: boolean;
  /** True when the runtime says a session-wide "always allow" is meaningful. */
  canRememberForSession: boolean;
  /** MCP server name when applicable. */
  server: string | null;
  /**
   * The call's arguments, structured.
   *
   * `detail` is a pretty-printed string for a human to read; this is the same
   * information as data, so the approval card can render a table rather than
   * re-parsing text the runtime already stringified.
   *
   * It lives on the ask -- not looked up afterwards from whichever tool call
   * happens to be open -- because that lookup is only correct when exactly one
   * call is in flight. Two parallel calls and the card could show one call's
   * arguments above the other call's Approve button, which is the one failure
   * this product must not have.
   *
   * Null when the runtime genuinely has no arguments to give.
   */
  args: unknown;
}

export type PermissionDecision =
  | { decision: 'approve_once' }
  | { decision: 'approve_for_session' }
  | { decision: 'deny'; feedback?: string }
  /** No human is available (unattended run with ask_on_write). */
  | { decision: 'no_user' };

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

export interface UsageDelta {
  model: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /**
   * Cost in USD.
   *
   * **Null means unpriced** -- nobody could put a number on this call. Never 0:
   * zero is a figure a UI renders as "free", and writing off a real charge is
   * the most expensive way to be wrong here. Every consumer of this field has
   * to have a branch for null.
   */
  costUsd: number | null;
  latencyMs: number;
  /** Estimated from a local rate card, or read off a receipt. */
  basis?: CostBasis;
  /**
   * The model that actually served the call, when the engine routes and says
   * so. `model` above is what the step is filed under; this is what ran.
   */
  servedModel?: string | null;
  /** What the adapter asked for. `auto` when the choice was delegated. */
  requestedModel?: string | null;
  /** Saving against `baselineModel`. Null when there is nothing to compare. */
  savingsUsd?: number | null;
  baselineReason?: BaselineReason | null;
  /** The model the saving was measured against. Names the comparison. */
  baselineModel?: string | null;
  /** False when the engine served the call but could not price it. */
  priced?: boolean;
  /** The engine's own id for this call, for support and reconciliation. */
  requestId?: string | null;
}

export type RuntimeEvent =
  /** A chunk of assistant text. Accumulate into the message body. */
  | { type: 'text_delta'; text: string }
  /** The assistant's completed message for this turn. */
  | { type: 'message'; text: string }
  /** Model reasoning summary, when the model emits one. */
  | { type: 'thinking'; text: string }
  /** A tool call started. */
  | {
      type: 'tool_start';
      toolCallId: string;
      server: string;
      tool: string;
      args: unknown;
    }
  /** A tool call finished. */
  | {
      type: 'tool_end';
      toolCallId: string;
      ok: boolean;
      result: unknown;
      error?: string;
    }
  /** Token accounting for one model call. */
  | { type: 'usage'; usage: UsageDelta }
  /** The runtime suspended a call and wants a decision. */
  | { type: 'permission'; ask: PermissionAsk }
  /** The turn is complete and the agent is idle. */
  | { type: 'idle' }
  /** Something went wrong. The run is over. */
  | { type: 'error'; message: string };

export type RuntimeEventHandler = (event: RuntimeEvent) => void;

/* ------------------------------------------------------------------ */
/* The interface                                                       */
/* ------------------------------------------------------------------ */

export interface RuntimeSession {
  /** The runtime's session id. Persist this to resume after a restart. */
  readonly sessionId: string;
  /** Send a prompt. Resolves when the turn reaches idle, error, or is cancelled. */
  send(prompt: string): Promise<void>;
  /** Resolve a suspended permission request. */
  decide(requestId: string, decision: PermissionDecision): void;
  /** Ask the agent to stop the current turn. */
  interrupt(): Promise<void>;
  /** Release in-memory resources. Session data survives for resume. */
  close(): Promise<void>;
  /** Subscribe to the event stream. Returns an unsubscribe function. */
  on(handler: RuntimeEventHandler): () => void;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  /** Rough tier so the router and the UI can talk about cost without a table. */
  tier: 'light' | 'balanced' | 'heavy';
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cachedInputUsdPerMTok: number;
}

export interface AuthStatus {
  authenticated: boolean;
  /** 'copilot' when signed in with GitHub, 'byok' for a direct provider key. */
  method: 'copilot' | 'byok' | 'none';
  detail: string;
}

/**
 * The six methods everything above this line is allowed to know about.
 */
export interface AgentRuntime {
  readonly engine: RuntimeEngine;
  /** Connect to the engine. Idempotent. */
  start(): Promise<void>;
  /** Tear down. Sessions on disk survive. */
  stop(): Promise<void>;
  /** Is there a usable credential? Drives the onboarding screen. */
  auth(): Promise<AuthStatus>;
  /** Models this engine will accept, with pricing for the router and spend UI. */
  models(): Promise<ModelDescriptor[]>;
  /** Open a fresh session. */
  startSession(spec: StartSessionSpec): Promise<RuntimeSession>;
  /**
   * Reattach to an existing session by its id.
   *
   * This is the method the P0 spike exists to prove: a thread interrupted by an
   * approval must be able to finish after the process restarts.
   */
  resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession>;
}
