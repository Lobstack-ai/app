/**
 * Domain model for the harness.
 *
 * These are the persisted entities and the vocabulary the whole system speaks.
 * Deliberately Slack-shaped: workspace -> channel -> thread -> message, with a
 * `run` hanging off a message so an agent execution renders inline in the
 * conversation instead of in a separate "jobs" screen.
 *
 * Nothing in here imports a vendor SDK. That is the point.
 */

export type Id = string;
export type IsoDate = string;

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

export interface Workspace {
  id: Id;
  name: string;
  /** Free-form facts every bot in the workspace can read. Markdown. */
  knowledgeMd: string;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Bots                                                                */
/* ------------------------------------------------------------------ */

/**
 * How a bot handles a tool call that wants to change something.
 *
 * `readOnly` is decided by the runtime adapter, not by us guessing from the
 * tool name -- the Copilot permission request carries a `readOnly` flag for MCP
 * tools and a `kind` discriminator ("read" | "write" | "shell" | "mcp" | ...)
 * for everything else.
 */
export type ApprovalPolicy =
  /** Every tool call, including reads, waits for a human. Paranoid mode. */
  | 'ask_always'
  /** Reads run free; anything that writes, executes or spends waits. Default. */
  | 'ask_on_write'
  /** Nothing waits. For trusted, well-scoped bots on a schedule. */
  | 'auto';

export type PresenceState = 'idle' | 'working' | 'needs_you' | 'stuck';

/**
 * Which model to use for which kind of step.
 *
 * The 10x cost gap between a light and a heavy model is the whole argument for
 * routing, so this is a first-class field rather than a setting buried in a
 * config file.
 */
export interface ModelPolicy {
  /** Does the real work: reasoning, writing, deciding. */
  primary: string;
  /** Triage, summarising, title generation, routine distillation. */
  light: string;
  /** Optional: reserved for explicit planning turns. Falls back to primary. */
  heavy?: string;
}

export interface Bot {
  id: Id;
  workspaceId: Id;
  name: string;
  /** Two-letter monogram or emoji. Rendered in the rail. */
  /** One line the user writes: "handles inbound support triage". */
  role: string;
  /** Base instructions. Composed with profileMd and workspace knowledge. */
  systemPrompt: string;
  /**
   * The bot's durable memory, as plain Markdown the user can read and edit.
   * Corrections land here. Deliberately not a hidden vector store.
   */
  profileMd: string;
  modelPolicy: ModelPolicy;
  /** Connector ids this bot may use. Empty array means none. */
  connectorIds: Id[];
  approvalPolicy: ApprovalPolicy;
  /** Pause the bot when its month-to-date spend exceeds this, in USD. 0 = no cap. */
  budgetUsd: number;
  archived: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Channels, threads, messages                                         */
/* ------------------------------------------------------------------ */

export type ChannelKind = 'dm' | 'channel';

export interface Channel {
  id: Id;
  workspaceId: Id;
  kind: ChannelKind;
  /** For a DM this is the bot's name; for a channel, "#ops". */
  name: string;
  /** Bots that can see and be mentioned in this channel. */
  memberBotIds: Id[];
  createdAt: IsoDate;
}

export type ThreadStatus = 'open' | 'archived';

export interface Thread {
  id: Id;
  channelId: Id;
  title: string;
  /**
   * The runtime's own session identifier, so a thread resumes after the
   * daemon restarts. Null until the first run starts.
   */
  runtimeSessionId: string | null;
  /** Which bot owns the runtime session for this thread. */
  botId: Id;
  status: ThreadStatus;
  createdAt: IsoDate;
  lastActiveAt: IsoDate;
}

export type AuthorKind = 'human' | 'bot' | 'system';

export interface Message {
  id: Id;
  threadId: Id;
  authorKind: AuthorKind;
  /** Bot id when authorKind is 'bot'; 'user' for humans; 'system' otherwise. */
  authorId: string;
  bodyMd: string;
  /** Set when this message was produced by a handoff from another bot. */
  handoffFromBotId: Id | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Runs, steps, tool calls                                             */
/* ------------------------------------------------------------------ */

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface Run {
  id: Id;
  /** The bot message this run produced. Created up-front, filled in as it goes. */
  messageId: Id;
  threadId: Id;
  botId: Id;
  status: RunStatus;
  /** What the user actually asked for. Kept for routine distillation. */
  prompt: string;
  error: string | null;
  /** Rolled up from steps so the run card does not need a join. */
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /**
   * Sum of the steps that could be priced. Still a number, because a partial
   * total is a real fact -- but it is only the whole bill when
   * `unpricedCalls` is 0, which is why that counter travels next to it.
   */
  costUsd: number;
  /** Model calls in this run that nobody could put a price on. */
  unpricedCalls: number;
  /** Saving the engine reported against what it measured itself on. */
  savingsUsd: number;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  /** Set when this run was started by a routine rather than a human. */
  routineId: Id | null;
}

/**
 * How a cost was arrived at.
 *
 * `estimate` is token counts times a rate card this process carries.
 * `receipt` is a number the seller sent back. They are different claims, and
 * the one sentence of small print under a spend figure depends on which it is.
 */
export type CostBasis = 'estimate' | 'receipt';

/**
 * Where a saving was measured from. See `describeSaving` in pricing.ts -- the
 * two values must never render identically.
 */
export type BaselineReason = 'named' | 'plan_ceiling';

export type StepKind = 'think' | 'tool' | 'message' | 'error';

export interface Step {
  id: Id;
  runId: Id;
  ordinal: number;
  kind: StepKind;
  /** Short human-readable line for the step drawer. */
  summary: string;
  /** What was asked for. `auto` when the choice was delegated to the engine. */
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** **Null means unpriced.** Never 0 for "we do not know". */
  costUsd: number | null;
  latencyMs: number;
  createdAt: IsoDate;

  /* ---- The receipt, when the engine sent one ---------------------- */

  /** The model that actually ran, which is where the money went. */
  servedModel: string | null;
  /** Kept beside `servedModel` so the two axes can be charted separately. */
  requestedModel: string | null;
  savingsUsd: number | null;
  baselineReason: BaselineReason | null;
  baselineModel: string | null;
  /**
   * True when a price came from the engine, false when the engine served the
   * call and could not price it, null on an engine that does not meter at all
   * -- where the cost is our own estimate and says so.
   */
  priced: boolean | null;
  /** The engine's id for the call. What support asks for. */
  requestId: string | null;
}

export interface ToolCall {
  id: Id;
  stepId: Id;
  runId: Id;
  /** MCP server name, or 'builtin' for the runtime's own tools. */
  server: string;
  tool: string;
  argsJson: string;
  resultJson: string | null;
  isReadOnly: boolean;
  ok: boolean | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Approvals                                                           */
/* ------------------------------------------------------------------ */

export type ApprovalState = 'pending' | 'granted' | 'denied' | 'expired';

/**
 * What kind of thing is being asked for. Mirrors the runtime's own
 * discriminator so the UI can render a diff for a write, a command line for a
 * shell call, and an argument table for an MCP tool.
 */
export type ApprovalKind =
  | 'read'
  | 'write'
  | 'shell'
  | 'mcp'
  | 'url'
  | 'custom_tool'
  | 'other';

export interface Approval {
  id: Id;
  runId: Id;
  threadId: Id;
  botId: Id;
  /** The runtime's request id. Opaque; used to resolve the suspended call. */
  requestId: string;
  kind: ApprovalKind;
  /** One line: "Send an email to 3 recipients". */
  intention: string;
  /** The tool or command being asked for. */
  target: string;
  /** Pretty-printed detail: a unified diff, a command, an argument table. */
  detail: string;
  /**
   * The same detail as structured JSON, so the client renders an argument
   * table without re-parsing a string the daemon just stringified.
   * Shape depends on `kind`; null when there is nothing structured to say.
   */
  detailJson: string | null;
  state: ApprovalState;
  /**
   * When granted with "always allow this", the rule we stored so the same
   * shape of call auto-approves next time.
   */
  rememberRule: string | null;
  decidedAt: IsoDate | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Connectors                                                          */
/* ------------------------------------------------------------------ */

export type ConnectorTransport = 'stdio' | 'http';
export type ConnectorStatus = 'unconfigured' | 'ready' | 'error';

export interface Connector {
  id: Id;
  workspaceId: Id;
  /** Registry key: 'github', 'gmail', 'filesystem', 'postgres', ... */
  kind: string;
  label: string;
  transport: ConnectorTransport;
  /** Command + args for stdio, or url + headers for http. No secrets here. */
  configJson: string;
  /**
   * Pointer into the OS keychain / vault. Never the secret itself, so a synced
   * database is not a breach.
   */
  credentialRef: string | null;
  status: ConnectorStatus;
  statusMessage: string | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Routines                                                            */
/* ------------------------------------------------------------------ */

export interface Routine {
  id: Id;
  botId: Id;
  name: string;
  /** The distilled, parameterised instruction. Editable by the user. */
  instructionMd: string;
  /** Restrict the routine to the tools the source run actually used. */
  toolAllowlist: string[];
  /** The thread this was learned from, for provenance. */
  sourceThreadId: Id | null;
  /** 5-field cron, evaluated in local time. Null = manual trigger only. */
  scheduleCron: string | null;
  enabled: boolean;
  lastRunAt: IsoDate | null;
  nextRunAt: IsoDate | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Artifacts                                                           */
/* ------------------------------------------------------------------ */

export type ArtifactKind = 'file' | 'link' | 'diff' | 'table';

export interface Artifact {
  id: Id;
  runId: Id;
  kind: ArtifactKind;
  title: string;
  /** File path, URL, or inline payload depending on kind. */
  uri: string;
  metaJson: string;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

/** What the bot rail renders. Cheap to compute, refreshed on every event. */
export interface BotPresence {
  botId: Id;
  state: PresenceState;
  /** Pending approvals across all this bot's threads. */
  pendingApprovals: number;
  /** Currently running runs. */
  activeRuns: number;
  /** Month-to-date spend in USD. */
  spendMtdUsd: number;
  /** True when spendMtdUsd has crossed the bot's budget and it is paused. */
  budgetPaused: boolean;
}

export interface ModelSpend {
  model: string;
  usd: number;
  tokensIn: number;
  tokensOut: number;
  /** Calls under this model that nobody could price. */
  unpriced: number;
}

export interface SpendSummary {
  workspaceId: Id;
  monthStart: IsoDate;
  totalUsd: number;
  byBot: Array<{ botId: Id; botName: string; usd: number; runs: number }>;
  /**
   * Spend by the model that actually served the call -- where the money went.
   *
   * This used to be the only axis, keyed on what was asked for, which is the
   * wrong one the moment routing is real: the chart said `auto` while the
   * charge landed on whichever model the router picked.
   */
  byModel: ModelSpend[];
  /**
   * Spend by the model that was *requested*, for the same period.
   *
   * Both axes, not one. Served answers "what am I paying for"; requested
   * answers "what did my policy ask for", and the gap between them is the
   * routing. One chart cannot say both.
   */
  byRequestedModel: ModelSpend[];
  /** Of `totalUsd`, how much came from a receipt rather than an estimate. */
  meteredUsd: number;
  /** Model calls in the period that carry no price at all. */
  unpricedCalls: number;
  /** Savings the engine reported, and where it measured them from. */
  savingsUsd: number;
  /** True when any reported saving was measured against a plan ceiling. */
  hasCeilingBaseline: boolean;
}
