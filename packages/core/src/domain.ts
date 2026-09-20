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
  /**
   * Skill ids whose instructions are folded into this bot's system prompt.
   *
   * Per-bot rather than per-workspace, and deliberately: a skill is a capability
   * of one agent, the same way a connector is. A workspace-wide skill would be
   * ambient knowledge every bot pays for on every turn, which is what
   * `Workspace.knowledgeMd` already is and is the reason it is used sparingly.
   */
  skillIds: Id[];
  approvalPolicy: ApprovalPolicy;
  /** Pause the bot when its month-to-date spend exceeds this, in USD. 0 = no cap. */
  budgetUsd: number;
  archived: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Skills                                                             */
/* ------------------------------------------------------------------ */

/**
 * An Agent Skill: a SKILL.md, stored.
 *
 * The contrast with `Connector` is the whole point and is worth stating where
 * both are declared. A connector holds auth config and a credential reference,
 * is bound to an account, and is worthless as text. A skill holds Markdown, has
 * no credential, and is worth exactly its text — you can paste it into another
 * agent and it works there. One grants access; the other teaches.
 *
 * Which is why nothing here touches the vault, the network, or the engine. A
 * skill works identically on `copilot`, `mock` and `lobstack`, because it is
 * prompt content and every engine has a prompt.
 */
export interface Skill {
  id: Id;
  workspaceId: Id;
  /** Directory name from the frontmatter `name`. Unique within a workspace. */
  slug: string;
  /** Human title, for the list. Falls back to the slug. */
  title: string;
  /** What it does and when to use it. The line the model matches on. */
  description: string;
  /** The SKILL.md body: everything below the frontmatter. */
  body: string;
  version: string;
  author: string;
  license: string;
  category: string;
  tags: string[];
  /** How it arrived. Shown in the list so a user can tell a paste from a folder. */
  source: SkillSource;
  /** For `folder`, the path it was read from, so it can be re-read. Else null. */
  sourcePath: string | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export type SkillSource = 'paste' | 'folder';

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
  /**
   * The bot this conversation was OPENED for.
   *
   * Not an owner. In a DM it is the only participant and is what lets the
   * thread resume without anyone being addressed. In a channel it is merely who
   * went first: whoever is addressed answers, and two bots may hold sessions in
   * one thread at the same time. The orchestrator used to read this as
   * exclusive and refuse everyone else, which is what made a second @mention in
   * `#general` fail.
   */
  botId: Id;
  status: ThreadStatus;
  createdAt: IsoDate;
  lastActiveAt: IsoDate;
}

export type AuthorKind = 'human' | 'bot' | 'system';

/** Why a bot that was addressed did not run. */
export type DispatchRefusal =
  /** The exchange has been through too many bot hops with no person in it. */
  | 'depth'
  /** Too many bot-to-bot turns in this thread too quickly. */
  | 'cooldown'
  /** One run tried to set off too many others at once. */
  | 'fanout'
  /** A bot addressed itself. A loop with one participant. */
  | 'self'
  /** Nobody is watching, so nobody can read what was said or answer it. */
  | 'unattended'
  /** The bot could not be started: archived, budget-paused, already busy. */
  | 'unavailable';

export const DISPATCH_REFUSALS: readonly DispatchRefusal[] = [
  'depth',
  'cooldown',
  'fanout',
  'self',
  'unattended',
  'unavailable',
];

export interface Message {
  id: Id;
  threadId: Id;
  authorKind: AuthorKind;
  /** Bot id when authorKind is 'bot'; 'user' for humans; 'system' otherwise. */
  authorId: string;
  bodyMd: string;
  /** Set when this message was produced by a handoff from another bot. */
  handoffFromBotId: Id | null;
  /**
   * Set on a bot's message when the bot addressed a colleague with it.
   *
   * `ask_teammate` writes the colleague's name into the body — "**@Ben** could
   * you check this" — and for a long time that was the only record that one
   * bot had spoken to another: a name inside a sentence, indistinguishable
   * from a bot that merely mentioned somebody. A handoff has always had
   * `handoffFromBotId` and a chip in the UI; the tool that is the point of the
   * product had nothing.
   *
   * So the ask is recorded here as a fact rather than as prose. Nothing reads
   * the body to find it, and "did a bot ask another bot" stops being a
   * question about text.
   */
  askedBotId: Id | null;
  /**
   * Set on the `system` notice posted when a bot was addressed and not called.
   *
   * The dispatcher's caps are the only thing between "bots can address each
   * other" and an exchange that runs until a budget stops it, and every one of
   * them already wrote a sentence into the thread. A sentence cannot be
   * counted, filtered or told apart from any other system line, so the
   * machine-readable half lives here.
   */
  refusal: { reason: DispatchRefusal; botId: Id } | null;
  /** The message this one replies to, for a threaded conversation. */
  parentId: Id | null;
  /**
   * How many bot hops produced this message.
   *
   * A human's message is 0. A bot message produced by a run that a depth-N
   * message triggered is N+1. The dispatcher refuses to invoke anyone once this
   * reaches its cap, which is the only thing standing between "bots can address
   * each other" and an exchange that runs until a monthly budget stops it.
   *
   * On the message rather than on the run, and in the database rather than in
   * memory, because a daemon restart must not hand a runaway conversation a
   * fresh allowance.
   */
  triggerDepth: number;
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
  costUsd: number;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  /** Set when this run was started by a routine rather than a human. */
  routineId: Id | null;
}

export type StepKind = 'think' | 'tool' | 'message' | 'error';

/**
 * What a reported saving was measured against.
 *
 * A saving is a subtraction, and a subtraction is only honest if the reader can
 * see what the first operand was. These are the only two first operands the
 * Gateway has, and they are not the same kind of claim:
 *
 *   `named`         the caller asked for a specific model and the router served
 *                   something cheaper. Like for like, and the difference is a
 *                   saving in the ordinary sense of the word.
 *   `plan_ceiling`  the caller sent `auto`, which names no model, so the Gateway
 *                   measured against the priciest model the plan allows. A real
 *                   comparison — and not one anybody asked to be measured
 *                   against, so it may not be presented as money saved.
 *
 * Null means the receipt did not say. That is treated as the unnamed case
 * everywhere: the flattering reading is the one we must not default to.
 */
export type BaselineReason = 'named' | 'plan_ceiling';

export interface Step {
  id: Id;
  runId: Id;
  ordinal: number;
  kind: StepKind;
  /** Short human-readable line for the step drawer. */
  summary: string;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  costUsd: number;
  /**
   * What the engine says this call would have cost otherwise, and against what.
   *
   * Null throughout for an engine that does not report a baseline — Copilot
   * bills a subscription and has nothing to compare against, and an older
   * Gateway predates the field. Never render `savingsUsd` without
   * `baselineReason`: `describeSaving` is the one place that decides the word.
   */
  savingsUsd: number | null;
  baselineModel: string | null;
  baselineReason: BaselineReason | null;
  baselineCostUsd: number | null;
  latencyMs: number;
  createdAt: IsoDate;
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

export interface SpendSummary {
  workspaceId: Id;
  monthStart: IsoDate;
  totalUsd: number;
  byBot: Array<{ botId: Id; botName: string; usd: number; runs: number }>;
  byModel: Array<{ model: string; usd: number; tokensIn: number; tokensOut: number }>;
  /**
   * Month-to-date savings, grouped by what each was measured against.
   *
   * Deliberately not one number. A single "saved $12.40" would fold like-for-
   * like routing in with comparisons against a plan ceiling nobody asked for,
   * and the view has no way to take that apart again.
   */
  savings: Array<{
    baselineReason: BaselineReason | null;
    baselineModel: string | null;
    savingsUsd: number;
  }>;
}
