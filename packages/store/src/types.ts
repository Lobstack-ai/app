/**
 * The store's public surface.
 *
 * Written before the implementation so the daemon can be built against it in
 * parallel. Everything is synchronous: better-sqlite3 is synchronous, the
 * daemon is single-process, and pretending otherwise would add ceremony
 * without adding concurrency.
 */

import type { PageAsk, ThreadPage } from './threadPage.js';
import type { Alarm } from '@harness/core';
import type { ComputerHolds,
  DataHolds, DataLeftovers } from '@harness/core';
import type { ActionClass, AutonomyGrant, CallShape, FileLevel, FolderGrant, Milestone, MilestoneKey, MilestoneSource, RevokeReason, Space, SpaceChange, TrustRecord } from '@harness/core';
import type { JobDecision, JobDecisionAction, JobDecisionStage, MetricsInput } from '@harness/core';
import type { ArgCheck, RouteInfo } from '@harness/core';
import type {
  SyncAttachmentCols,
  SyncArtifactCols,
  SyncBodyKind,
  SyncBotCols,
  SyncChannelCols,
  SyncFieldVersions,
  SyncMemoryCols,
  SyncMessageCols,
  SyncRoutineCols,
  SyncRunCols,
  SyncStepCols,
  SyncThreadCols,
  SyncTriggerCols,
  SyncWorkspaceCols,
} from '@harness/core';
import type {
  Effort,
  EvidenceRef,
  Improvement,
  ReplaySummary,
  ImprovementKind,
  ImprovementSource,
  ImprovementStatus,
  Job,
  JobOrigin,
  JobPlan,
  JobStatus,
  HistoryHit,
  HistorySearch,
  MemoryActor,
  MemoryEvent,
  MemoryItem,
  MemoryKind,
  MemoryScope,
  RecallHit,
  Attachment,
  Approval,
  ApprovalState,
  Artifact,
  BaselineReason,
  Bot,
  BotPresence,
  ColumnType,
  CostBasis,
  DataTable,
  LedgerFilter,
  LedgerRun,
  TableAccess,
  TableAccessMode,
  TableRow,
  Channel,
  Connector,
  Id,
  Initiator,
  Message,
  RouteDecision,
  Relay,
  MessageAsk,
  ComputerAction,
  FeedbackEvent,
  FeedbackKind,
  ProposedTaste,
  TasteProposal,
  TasteStatus,
  Repo,
  RepoState,
  Routine,
  Trigger,
  TriggerEvent,
  RoutineMiss,
  Run,
  RunStatus,
  Skill,
  SkillVersion,
  SkillVersionSource,
  ReplayReport,
  SpendSummary,
  ModelCallSource,
  Step,
  Thread,
  ToolCall,
  Workspace,
  AutomationRun,
  CatchUpPolicy,
  WorkflowRun,
  WorkflowRunStatus,
  WorkflowStep,
  WorkflowStepState,
  BotWallet,
  ChainPayment,
  ChainPaymentKind,
  ChainPaymentStatus,
  PaymentPlanDetail,
  SpendingRules,
  BotScoreDay,
  DayKey,
  IsoDate as ScoreIsoDate,
  RunOutcome,
  ScoredRun,
} from '@harness/core';

export interface WorkspaceRepo {
  get(): Workspace;
  update(
    patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd' | 'memoryBudgetChars' | 'logo' | 'billTo' | 'historyRetentionDays' | 'astacRunsDays' | 'routeWithModel' | 'labsDesktop' | 'desktopApps' | 'labsPayments' | 'labsLearning' | 'labsLearningImprovements' | 'labsLearningAutonomy' | 'modelRouting'>>,
  ): Workspace;
}

export interface BotRepo {
  list(opts?: { includeArchived?: boolean }): Bot[];
  get(id: Id): Bot | undefined;
  require(id: Id): Bot;
  findByName(name: string): Bot | undefined;
  create(input: {
    name: string;
    role: string;
    systemPrompt: string;
    approvalPolicy?: Bot['approvalPolicy'];
    connectorIds?: Id[];
    skillIds?: Id[];
    modelPolicy?: Bot['modelPolicy'];
    /** What runs it: null or absent for the workspace's runtime (Bot.runtime). */
    runtime?: string | null;
    avatar?: string | null;
  }): Bot;
  /**
   * `updatedAt` is store-managed and therefore not patchable: a caller that
   * passed one would be silently overwritten, which is the same silent no-op
   * as dropping the field.
   */
  update(id: Id, patch: Partial<Omit<Bot, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>>): Bot;
  archive(id: Id): void;
  /** Append a line to the bot's durable memory. Used by the `remember` tool. */
  /** When this bot last looked back at its work (bots that learn, step 2). Null: never. */
  lastReviewAt(id: Id): string | null;
  markReviewed(id: Id, at: string): void;
  appendProfile(id: Id, line: string): Bot;
}

export interface ChannelRepo {
  /** Excludes archived channels by default, the same as `bots.list`. */
  list(opts?: { includeArchived?: boolean }): Channel[];
  get(id: Id): Channel | undefined;
  require(id: Id): Channel;
  create(input: {
    kind: Channel['kind'];
    name: string;
    memberBotIds: Id[];
    purpose?: string;
    leadBotId?: Id | null;
    proactive?: boolean;
  }): Channel;
  setMembers(id: Id, memberBotIds: Id[]): Channel;
  /** Change the team fields (migration 52). Only the fields present change. */
  update(
    id: Id,
    patch: Partial<Pick<Channel, 'purpose' | 'brief' | 'leadBotId' | 'proactive' | 'digestRoutineId' | 'plays'>>,
  ): Channel;
  /** The DM channel for a bot, created on demand. */
  dmFor(botId: Id, botName: string): Channel;
  archive(id: Id): void;
}

export interface ThreadRepo {
  listByChannel(channelId: Id): Thread[];
  get(id: Id): Thread | undefined;
  require(id: Id): Thread;
  create(input: { channelId: Id; botId: Id; title?: string }): Thread;
  setRuntimeSession(id: Id, runtimeSessionId: string | null): Thread;
  setTitle(id: Id, title: string): Thread;
  touch(id: Id): Thread;
  archive(id: Id): void;
  /**
   * Delete a thread and, by cascade, its messages, runs, steps and tool calls.
   * Only for scratch threads nobody was shown (the replay test's); a person's
   * conversation is archived, never removed.
   */
  remove(id: Id): void;
  /** Record that the person declined to save this thread as a skill. */
  dismissSkillHint(id: Id): Thread;
  /** Threads that have a live runtime session, for rehydration on boot. */
  withRuntimeSessions(): Thread[];
}

export interface MessageRepo {
  listByThread(threadId: Id): Message[];
  /** The last `limit` messages of a thread, oldest first: the end of the conversation without reading all of it. */
  tailByThread(threadId: Id, limit: number): Message[];
  get(id: Id): Message | undefined;
  create(input: {
    threadId: Id;
    authorKind: Message['authorKind'];
    authorId: string;
    bodyMd: string;
    handoffFromBotId?: Id | null;
    /** The colleague this message addresses, when a bot used `ask_teammate`. */
    askedBotId?: Id | null;
    /** Set on a `system` notice that records a dispatch the workspace refused. */
    refusal?: Message['refusal'];
    parentId?: Id | null;
    /** How many bot hops produced this. Omitted means 0 — a human's depth. */
    triggerDepth?: number;
    /** The delegated job this message is the card for. */
    jobId?: Id | null;
    /** A member's part of a team run: the lead's message it belongs to (migration 52). */
    partOf?: Id | null;
  }): Message;
  setBody(id: Id, bodyMd: string): Message;
  appendBody(id: Id, chunk: string): Message;
  /** How the router read this message (migration 34). Null clears it. */
  setRoute(id: Id, route: RouteDecision | null): Message;
  /** Where a relay to several agents is (migration 50). Null clears it. */
  setRelay(id: Id, relay: Relay | null): Message;
  /** The question an agent asked with choices (migration 51). Null clears it. */
  setAsk(id: Id, ask: MessageAsk | null): Message;
  /** Messages whose relay is still running or held, for recovery after a restart. */
  listOpenRelays(): Message[];
  /** Messages with a relay sent since `since`, and every one still open, newest first. */
  listRelays(since: string): Message[];
}

export interface AttachmentRepo {
  listByMessage(messageId: Id): Attachment[];
  listByThread(threadId: Id): Attachment[];
  /**
   * The attachments an agent in `threadId` may read in the Library tools,
   * newest first: those in that conversation and every open one
   * (repos/readable.ts). `query` matches the name, case-insensitively.
   */
  listReadable(opts: { threadId: Id; query?: string; limit: number }): Array<{ attachment: Attachment; threadId: Id }>;
  create(input: {
    messageId: Id;
    kind: Attachment['kind'];
    name: string;
    mediaType: string;
    bytes: number;
    sha256: string;
  }): Attachment;
  /** How many rows still point at these bytes. */
  referenceCount(sha256: string): number;
}

export interface RunRepo {
  get(id: Id): Run | undefined;
  require(id: Id): Run;
  listByThread(threadId: Id): Run[];
  create(input: {
    messageId: Id;
    threadId: Id;
    botId: Id;
    prompt: string;
    routineId?: Id | null;
    /** Who set this going. Required: a default here is how the column becomes a lie. */
    initiator: Initiator;
    /** The thinking dial for this run. See `Run.effort`. */
    effort?: Effort | null;
    /** The person who started it, by name, on a shared server. See `Run.startedBy`. */
    startedBy?: string | null;
    /** The client it is billed to. See `Run.client`. */
    client?: string | null;
    /** The workflow run this is a step of. See `Run.workflowRunId`. */
    workflowRunId?: Id | null;
    /** Reads real, acting calls only described. See `Run.dryRun`. */
    dryRun?: boolean;
  }): Run;
  setStatus(id: Id, status: RunStatus, error?: string | null): Run;
  addUsage(id: Id, u: { tokensIn: number; tokensOut: number; tokensCached: number; tokensCacheWrite?: number; costUsd: number; route?: RouteInfo | null }): Run;
  finish(id: Id, status: Extract<RunStatus, 'done' | 'failed' | 'cancelled'>, error?: string | null): Run;
  /** Runs that are running or awaiting approval. Drives presence. */
  active(): Run[];
  /** Month-to-date spend by bot. */
  spendByBot(sinceIso: string): Array<{ botId: Id; usd: number; runs: number }>;
  /** Total spend on runs started since this instant. */
  spendSince(sinceIso: string): number;
  /**
   * Runs that ended since this instant, newest first; only `botId`'s when
   * given -- filtered in the query, so a busy team's other agents cannot fill
   * the limit before this one's runs are reached.
   */
  finishedSince(sinceIso: string, limit: number, botId?: Id): Run[];
  /** One bot's ended runs, not Dry Runs, newest started first: what a replay can test against. */
  endedByBot(botId: Id, limit: number): Run[];
  /**
   * Finished runs a PERSON started that did real work: called at least one
   * tool or produced a file. "It answered me" is not "it did something", and
   * the first-run checklist is only done when something was done.
   */
  realTaskCount(): number;
  /**
   * Runs for the ledger, newest first, with each one's cost label worked out
   * from its steps. Filtered on the same `started_at` and `cost_usd` Spend
   * reads, so the two agree. A client filter matches by tag, so "Acme" and
   * "acme" are one client here exactly as they are in the totals.
   */
  ledger(filter: LedgerFilter): LedgerRun[];
  /** Every client name a run has been billed to, alphabetically. */
  clients(): string[];
}

export interface StepRepo {
  listByRun(runId: Id): Step[];
  /**
   * Every step of every run in a thread, ordered by run then ordinal. One
   * query, so rendering a thread does not fan out into a `listByRun` per run.
   */
  listByThread(threadId: Id): Step[];
  get(id: Id): Step | undefined;
  create(input: {
    runId: Id;
    kind: Step['kind'];
    summary: string;
    model?: string | null;
  }): Step;
  complete(
    id: Id,
    u: {
      tokensIn?: number;
      tokensOut?: number;
      tokensCached?: number;
      tokensCacheWrite?: number;
      costUsd?: number;
      /**
       * What the engine says this call would otherwise have cost, and against
       * what. Omitted by every engine but the Gateway, and omitted leaves the
       * columns NULL rather than writing a zero saving.
       */
      savingsUsd?: number | null;
      baselineModel?: string | null;
      baselineReason?: BaselineReason | null;
      baselineCostUsd?: number | null;
      /** How `costUsd` is known. Set, not summed; omitted leaves it as it was. */
      costBasis?: CostBasis | null;
      latencyMs?: number;
      summary?: string;
    },
  ): Step;
  /**
   * Add streamed reasoning to a `think` step, in SQL so many small chunks are
   * cheap. Capped at REASONING_CAP characters, with a marker when cut.
   */
  appendReasoning(id: Id, chunk: string): Step;
  /** The browser after this step acted (E8.1). */
  setScreenshot(id: Id, sha: string): Step;
  spendByModel(sinceIso: string): Array<{ model: string; usd: number; tokensIn: number; tokensOut: number }>;
  /** Month-to-date savings, grouped by what each was measured against. */
  savingsByBaseline(
    sinceIso: string,
  ): Array<{ baselineReason: BaselineReason | null; baselineModel: string | null; savingsUsd: number }>;
}

export interface ToolCallRepo {
  listByRun(runId: Id): ToolCall[];
  /** Every tool call of every run in a thread, in the same order as its steps. */
  listByThread(threadId: Id): ToolCall[];
  get(id: Id): ToolCall | undefined;
  findByStep(stepId: Id): ToolCall | undefined;
  create(input: {
    stepId: Id;
    runId: Id;
    server: string;
    tool: string;
    args: unknown;
    isReadOnly: boolean;
    /** See `ToolCall.argCheck`. */
    argCheck?: ArgCheck;
  }): ToolCall;
  /** The call ran with words the person changed on its card. */
  setArgs(id: Id, args: unknown): void;
  complete(
    id: Id,
    /** `simulated`: a dry run's call that was not made. See `ToolCall.simulated`. */
    input: { ok: boolean; result: unknown; injection?: ToolCall['injection']; simulated?: boolean },
  ): ToolCall;
  /** Calls to anything but the app's own tool server, newest first (an engine's own tools are `builtin`), with the agent that made each. Dry runs are left out: nothing was called. */
  outsideSince(sinceIso: string): { botId: Id; runId: Id; server: string; tool: string; argsJson: string; at: string }[];
  /** What agents called since then, the app's own tools too, newest first and no more than `limit`. Only calls that were made and went through. */
  madeSince(sinceIso: string, limit: number): { botId: Id; runId: Id; server: string; tool: string; argsJson: string; at: string }[];
  /** Distinct `server/tool` pairs a run actually used. Feeds routine allowlists. */
  toolNamesForThread(threadId: Id): string[];
}

export interface ApprovalRepo {
  get(id: Id): Approval | undefined;
  require(id: Id): Approval;
  findByRequestId(requestId: string): Approval | undefined;
  listPending(): Approval[];
  /**
   * Decided approvals, newest first. The audit trail is a product feature --
   * what a bot was allowed to do, and who said so -- so it is read from
   * storage rather than reconstructed from a client's event history.
   */
  listDecided(limit?: number): Approval[];
  listByRun(runId: Id): Approval[];
  listByThread(threadId: Id): Approval[];
  /**
   * A bot's granted approvals of one kind, newest first -- the precedent a new
   * request is compared against. Server matching happens on the caller's side
   * because the server lives inside `detailJson`.
   */
  listGrantedForBot(botId: Id, kind: Approval['kind'], limit?: number): Approval[];
  /** How many requests each workspace rule refused since then, by the rule's name (`detailJson.workspaceRule`). */
  stoppedByRule(sinceIso: string): Record<string, number>;
  /** Record an extra answer given with a yes. See `Approval.choice`. */
  setChoice(id: Id, choice: 'turn_on' | null): Approval;
  /** The person changed the words before saying yes: what the card, and the receipt after it, say was asked. */
  setDetail(id: Id, detail: string, detailJson: string | null): Approval;
  create(
    input: Omit<
      Approval,
      'id' | 'state' | 'decidedAt' | 'createdAt' | 'rememberRule' | 'decidedBy' | 'decidedByName'
    >,
  ): Approval;
  /**
   * Settle an approval, recording WHO settled it.
   *
   * `decidedBy` is required rather than defaulted, because the whole reason the
   * column exists is that the decisions nobody saw were the ones with no trail.
   * A default would quietly label every policy decision as a person's.
   */
  decide(
    id: Id,
    state: Exclude<ApprovalState, 'pending'>,
    decidedBy: 'person' | 'policy',
    rememberRule?: string | null,
    /** Which person, on a shared server. Omitted for the policy and for tests. */
    decidedByName?: string | null,
    /** Where the answer came from when it was not this window: a paired phone by name, or Telegram. */
    via?: { kind: 'phone' | 'telegram'; label: string } | null,
  ): Approval;
  /** Rules the user granted with "always allow", scoped to a bot. */
  rememberedRules(botId: Id): Set<string>;
  countPendingByBot(): Map<Id, number>;
}

export interface RepoRepo {
  list(): Repo[];
  get(id: Id): Repo | undefined;
  findByName(name: string): Repo | undefined;
  create(input: {
    name: string;
    /** Defaults to 'clone'. 'local' is a git repository already on this machine. */
    kind?: Repo['kind'];
    remoteUrl: string;
    defaultBranch?: string;
    credentialKey?: string | null;
    /**
     * Omitted means the default registry allowlist -- a new repo starts jailed.
     * An explicit `null` means no jail and is respected: a caller saying so is
     * making a choice, and defaulting over it would overrule them silently.
     */
    networkAllow?: string[] | null;
  }): Repo;
  update(id: Id, patch: Partial<Omit<Repo, 'id' | 'workspaceId' | 'createdAt'>>): Repo;
  /** Convenience for the clone path, which only ever moves the state. */
  setState(id: Id, state: RepoState, error?: string | null): Repo;
  remove(id: Id): void;
}

export interface TriggerRepo {
  list(): Trigger[];
  get(id: Id): Trigger | undefined;
  require(id: Id): Trigger;
  create(input: {
    botId: Id;
    name: string;
    kind: Trigger['kind'];
    instructionMd: string;
    /** Vault key. The secret itself never reaches the store. */
    secretRef: string;
    toolAllowlist?: string[];
    sourceThreadId?: Id | null;
    repoFilter?: string | null;
    actorLogin?: string | null;
    /* v28 */
    source?: Trigger['source'];
    config?: Record<string, unknown>;
    filter?: Trigger['filter'];
    postChannelId?: Id | null;
    maxPerMinute?: number;
    maxPerDay?: number;
    createdBy?: Trigger['createdBy'];
    inboxId?: Id | null;
    enabled?: boolean;
  }): Trigger;
  update(id: Id, patch: Partial<Omit<Trigger, 'id' | 'source' | 'createdAt'>>): Trigger;
  remove(id: Id): void;
  /** The trigger fed by this lobstack.ai inbox, if this workspace has it. */
  byInbox(inboxId: Id): Trigger | undefined;
  /** What a polling source remembers between looks. Opaque to the store. */
  getState(id: Id): Record<string, unknown>;
  setState(id: Id, state: Record<string, unknown>): void;
  /** Cheap pre-check. The UNIQUE index is still the authority; see `recordEvent`. */
  seenDelivery(triggerId: Id, deliveryId: string): boolean;
  /**
   * Record one delivery. Returns null when this delivery is already recorded,
   * which is a retry rather than an error.
   */
  recordEvent(input: {
    triggerId: Id;
    deliveryId: string;
    eventName: string;
    outcome: TriggerEvent['outcome'];
    runId?: Id | null;
    threadId?: Id | null;
    injectionJson?: string | null;
    summary?: string | null;
    detail?: string | null;
    test?: boolean;
    receivedAt?: string;
  }): TriggerEvent | null;
  listEvents(triggerId: Id, limit?: number): TriggerEvent[];
  /** Keep the newest `keep` events per trigger; the log is for reading, not for ever. */
  pruneEvents(triggerId: Id, keep: number): void;

  /* The inbox queue: written before ack, cleared once handled. */
  storeInboxEvent(input: InboxEventInput): boolean;
  openInboxEvents(limit?: number): InboxEventRow[];
  markInboxEventHandled(id: string): void;
}

export interface InboxEventInput {
  id: string;
  inboxId: string;
  receivedAt: string;
  contentType: string;
  headers: Record<string, string>;
  body: string;
}

export interface InboxEventRow extends InboxEventInput {
  storedAt: string;
}

export interface SkillRepo {
  list(): Skill[];
  get(id: Id): Skill | undefined;
  require(id: Id): Skill;
  bySlug(slug: string): Skill | undefined;
  /**
   * Add a skill, or replace the one already under this slug.
   *
   * `replaced` tells the caller which happened, so the UI can say "updated"
   * rather than "added" — re-pasting a skill you already have is the common
   * case, not an error.
   */
  upsert(input: {
    slug: string;
    title: string;
    description: string;
    body: string;
    version: string;
    author: string;
    license: string;
    category: string;
    tags: string[];
    source: Skill['source'];
    sourcePath?: string | null;
    sourceThreadId?: Id | null;
    /** Who and why, for the version this write appends. Absent: worked out from `source`. */
    versionMeta?: SkillVersionMeta;
  }): { skill: Skill; replaced: boolean };
  rename(id: Id, slug: string, title: string, meta?: SkillVersionMeta): Skill;
  /**
   * Change what a skill SAYS, in place.
   *
   * Separate from `upsert` rather than folded into it, because the two answer
   * different questions. `upsert` is "here is a whole SKILL.md, make the skill
   * under this slug be that", which is what a paste means and which overwrites
   * every field including the ones the file happened to omit. This is "change
   * these fields and leave the rest alone", which is what an edit means.
   *
   * Reaching `upsert` from an editor would mean the UI re-rendering a complete
   * SKILL.md from the fields on screen and posting it back -- the export-and-
   * re-paste round trip this exists to remove, performed invisibly, with the
   * same failure: anything the renderer does not know how to emit is silently
   * dropped on every save.
   *
   * Every field optional; `undefined` means "not touching it". `slug` is NOT
   * here on purpose -- it is the identity, a rename has to check for a
   * collision, and `rename` already does.
   */
  edit(
    id: Id,
    patch: Partial<Pick<Skill, 'title' | 'description' | 'body' | 'version' | 'author' | 'license' | 'category' | 'tags'>>,
    /** Who and why, for the version this write appends. Absent: a person (`user`). */
    meta?: SkillVersionMeta,
  ): Skill;
  remove(id: Id): void;
  /** Every version of a skill, newest first. */
  versions(skillId: Id): SkillVersion[];
  version(skillId: Id, n: number): SkillVersion | undefined;
  /** The version that was current at an ISO time: what a past run saw. */
  versionAt(skillId: Id, at: string): SkillVersion | undefined;
}

/**
 * Attached to a skill write so the version it appends says who made it and
 * why. Every write that changes the words appends one (repos/skills.ts).
 */
export interface SkillVersionMeta {
  source: SkillVersionSource;
  /** A person's name, a bot id, or null. */
  createdBy?: string | null;
  improvementId?: Id | null;
}

/** A shape's track record, as stored (repos/trust.ts). */
export interface StoredTrustRecord extends TrustRecord {
  botId: Id;
  fingerprint: string;
  kind: Approval['kind'];
  server: string | null;
  target: string;
  actionClass: ActionClass;
  label: string;
  updatedAt: string;
}

/** Earned autonomy's track records (core/src/autonomy.ts). A cache over approvals, feedback and runs. */
export interface TrustRepo {
  /** Work one shape's record out again from the source rows, and store it. */
  rebuild(botId: Id, shape: CallShape): StoredTrustRecord;
  get(botId: Id, fingerprint: string): StoredTrustRecord | undefined;
  listByBot(botId: Id): StoredTrustRecord[];
  /** Every shape decided in a run, with the grants that approved any of it. */
  shapesInRun(runId: Id): Array<{ botId: Id; shape: CallShape; approvalIds: string[]; grantIds: string[] }>;
  /** Every record, from scratch: the backfill. Returns how many. */
  rebuildAll(): number;
}

/** Permissions a person kept (migration 45). Local to this machine; never synced. */
/** Moments that happen once (migration 54, repos/milestones.ts). Never overwritten. */
export interface MilestoneRepo {
  get(key: MilestoneKey): Milestone | undefined;
  /** Record it, if it was not already. True when this call is the one that recorded it. */
  mark(key: MilestoneKey, at?: string, source?: MilestoneSource, ref?: string | null): boolean;
}

/* ------------------------------------------------------------------ */
/* Account sync bookkeeping (migration 58, repos/sync.ts)              */
/* ------------------------------------------------------------------ */

/** One item waiting to be pushed. */
export interface SyncOutboxEntry {
  kind: SyncBodyKind;
  localId: string;
  /** When it first became dirty. Among items with as many failures, the queue is oldest first. */
  dirtyAt: string;
  /** Set anew on every mark, from a counter that never goes back; `done` and `failed` act only on the rev they read. */
  rev: number;
  /** Failed pushes since the item last changed. */
  attempts: number;
  lastError: string | null;
  /** Not drained before this (backoff after a failure); null is due now. */
  nextAttemptAt: string | null;
}

/**
 * Items with a change not yet pushed. Assumes ONE draining worker per
 * workspace database: `drain` claims nothing, so two workers would push the
 * same item twice (harmless to the data, wasteful on the wire).
 */
export interface SyncOutboxRepo {
  /**
   * Mark an item dirty. Idempotent: one row per item, keeping its place in the
   * queue. A new change gets a new rev and clears the failure count and
   * backoff, so an item that hit `maxAttempts` drains again once it is edited.
   */
  markDirty(kind: SyncBodyKind, localId: string, at?: string): void;
  /**
   * Up to `limit` entries that are due at `now`, fewest failures first, then
   * oldest. Skips entries that failed `maxAttempts` times or more. Claims nothing.
   */
  drain(limit: number, opts?: { maxAttempts?: number; now?: string }): SyncOutboxEntry[];
  /** Pushed. Removes the entry unless it was marked again since `rev` was read. True when removed. */
  done(kind: SyncBodyKind, localId: string, rev: number): boolean;
  /**
   * The push of `rev` failed: count it, keep the reason, and hold the entry
   * back by `syncOutboxBackoffMs`. A no-op (false) if the item changed since.
   */
  failed(kind: SyncBodyKind, localId: string, rev: number, error: string, at?: string): boolean;
  get(kind: SyncBodyKind, localId: string): SyncOutboxEntry | undefined;
  count(): number;
}

/** What this device last saw of one item. */
export interface SyncItemState {
  /** The blinded id (core/sync crypto `blindId`). */
  sid: string;
  kind: SyncBodyKind;
  localId: string;
  version: number;
  epoch: number;
  /** Hash of the body last written or applied, to skip pushing what did not change. */
  hash: string;
  fieldVersions: SyncFieldVersions;
  /** The newest version seen is a tombstone. The row stays so older versions are still refused. */
  deleted: boolean;
  /**
   * Append-only kinds: the device that first wrote the item (migration 59).
   * Set once; a later record never changes it. Null or absent when unknown.
   */
  writer?: string | null;
}

export interface SyncItemRepo {
  get(kind: SyncBodyKind, localId: string): SyncItemState | undefined;
  bySid(sid: string): SyncItemState | undefined;
  /**
   * Record a version as applied (pulled) or accepted (pushed), tombstones
   * included (`deleted: true`). Never goes backwards: a version below the one
   * recorded is a rollback (spec §1, guarantee 3) and is refused with false,
   * even after a delete. The same version again is accepted. Throws if `sid`
   * already belongs to another item. There is no hard delete on purpose.
   */
  recordApplied(state: SyncItemState): boolean;
}

/** The row-backed kinds account sync reads and writes here. `approval` waits for A6 (approvals over sync). */
export type SyncAppliedKind = 'workspace' | 'agent' | 'channel' | 'thread' | 'message' | 'run' | 'artifact' | 'memory' | 'routine' | 'trigger';

/**
 * One item's rows, allow-listed columns only (core SYNC_SOURCE_COLUMNS), plus
 * a bot's local connector and skill ids, which never leave the computer: the
 * engine turns them into kinds and slugs and back.
 */
export interface SyncRowSet {
  workspace: { workspace: SyncWorkspaceCols };
  agent: { bot: SyncBotCols; connectorIds: string[]; skillIds: string[] };
  channel: { channel: SyncChannelCols };
  thread: { thread: SyncThreadCols };
  message: { message: SyncMessageCols; attachments: SyncAttachmentCols[] };
  /** `syncedFrom`: the device the run ran on, when not this one (run.synced_from, migration 59). */
  run: { run: SyncRunCols; steps: SyncStepCols[]; syncedFrom: string | null };
  artifact: { artifact: SyncArtifactCols };
  memory: { memory: SyncMemoryCols };
  routine: { routine: SyncRoutineCols };
  trigger: { trigger: SyncTriggerCols };
}

/**
 * Account sync's access to item rows (repos/syncRows.ts). The engine never
 * runs SQL itself; it reads and writes items through this, and every write
 * is one transaction with the rollback check.
 */
export interface SyncRowsRepo {
  /** This database's own workspace row id (not the registry's id). */
  workspaceRowId(): string;
  read<K extends SyncAppliedKind>(kind: K, localId: string): SyncRowSet[K] | undefined;
  /**
   * Write a received item and record its version in one transaction.
   * 'rollback' (and nothing written) when `record.version` is older than the
   * one recorded. Throws (and writes nothing) when the rows do not fit, for
   * example a thread whose channel is not here yet.
   */
  apply<K extends SyncAppliedKind>(kind: K, rows: SyncRowSet[K], record: SyncItemState): 'applied' | 'rollback';
  /** A tombstone: removes a routine or trigger, and records the deleted version, in one transaction. */
  remove(kind: SyncAppliedKind, localId: string, record: SyncItemState): 'applied' | 'rollback';
  /**
   * Ids of one kind, newest first (spec §5.4 backfill). `since`/`before`
   * bound the kind's time column (created, last active, started), so
   * backfill can send the last 90 days before older history.
   */
  listIds(kind: SyncAppliedKind, opts: { limit: number; offset: number; since?: string; before?: string }): string[];
}

/** Items waiting to be applied (migration 59): the sealed envelope as it came, one row per item. */
export interface SyncParkedEntry {
  sid: string;
  version: number;
  envelopeJson: string;
  parkedAt: string;
}

export interface SyncParkedRepo {
  /** Keep an item for later. A newer version replaces an older one; an older one is ignored. False when ignored or full. */
  park(entry: SyncParkedEntry, max: number): 'parked' | 'older' | 'full';
  /** Oldest first. */
  list(limit: number): SyncParkedEntry[];
  /** Dealt with: remove it, unless a newer version was parked meanwhile. */
  remove(sid: string, version: number): boolean;
  count(): number;
}

/**
 * Account sync's handle on a store (store.ts `accountSyncStore`): row access
 * and parked items. Not on `Store`, so nothing but the engine reaches it.
 */
export interface AccountSyncStoreHandle {
  rows: SyncRowsRepo;
  parked: SyncParkedRepo;
}

/** Small named values: the feed cursor and the like. Never keys. Reserved keys (SYNC_META_RESERVED_KEYS) can be read but not set or deleted. */
export interface SyncMetaRepo {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): boolean;
}

/** The desktop's workspaces, and which one a conversation belongs to (repos/spaces.ts). */
export interface SpaceRepo {
  /** Open and closed, the first one first. */
  list(): Space[];
  get(id: Id): Space | undefined;
  create(space: Omit<Space, 'id' | 'closedAt' | 'createdAt'>): Space;
  update(id: Id, change: SpaceChange & { closedAt?: string | null }): Space;
  /** The workspace a conversation was started in, if it was written down. */
  of(threadId: Id): Id | null;
  /** Written once. A job stays with the workspace it was started in. */
  put(threadId: Id, spaceId: Id): boolean;
  /** Every conversation started in one that isn't the first. */
  threads(): Record<Id, Id>;
  /** What the work in it cost and what was paid in it, since it was made. */
  spentUsd(id: Id): number;
}

/** What has words in it from an app only some AI may read (repos/careful.ts). `id`: a conversation, a note or a table. */
export interface CarefulRepo {
  apps(id: Id): string[];
  /** Kept once, and for good. */
  mark(id: Id, app: string): void;
  /** A note deleted, with its history. `memory.forget` keeps it so it can be restored. */
  eraseNote(id: Id): void;
}

/** Alarms, reminders and follow-ups (repos/alarms.ts). */
export interface AlarmRepo {
  /** What is set first, soonest first; then what rang and nobody has seen. */
  list(): Alarm[];
  get(id: Id): Alarm | undefined;
  create(alarm: Pick<Alarm, 'label' | 'at' | 'repeat' | 'timezone' | 'botId' | 'threadId' | 'then'>): Alarm;
  set(id: Id, patch: Partial<Pick<Alarm, 'at' | 'state' | 'seen'>>): Alarm | undefined;
  delete(id: Id): boolean;
}

/** "Allow this folder for <agent>": the folders each agent reads without asking (repos/folderGrants.ts). */
export interface FolderGrantRepo {
  /** One agent's, or everybody's, newest first. `blocks`: with the files it still asks about inside a folder it may read. */
  list(botId?: Id, blocks?: boolean): FolderGrant[];
  /** What the person chose in Files, for a file or a folder and everything in it. The agent's rows as they are after. */
  set(botId: Id, path: string, level: FileLevel): FolderGrant[];
  /** A file, or a folder with what is in it, has another path now: what was said about it goes with it. The agents it was about. */
  moved(from: string, to: string): Id[];
  /** Deleted for good: nothing is said about that path any more. */
  forget(path: string): Id[];
  /** What the nearest yes or no over a path says. */
  level(botId: Id, path: string): FileLevel;
  /** Kept once: allowing the same folder again changes nothing. */
  allow(botId: Id, path: string): FolderGrant;
  /** Take one back. Undefined when it is not there. */
  revoke(id: Id): FolderGrant | undefined;
  /** Whether a path is inside a folder this agent was allowed. */
  covers(botId: Id, path: string): boolean;
  /** Count one read that went ahead because of a grant: the closest folder covering it. Undefined when none does. */
  use(botId: Id, path: string): FolderGrant | undefined;
  /** Put back one that was taken back, as it was ("Ask again" › Undo). */
  restore(grant: FolderGrant): FolderGrant;
}

/** One agent's door for apps outside Lobstack (migration 61, server outsideMcp.ts). */
export interface OutsideAccessRow {
  botId: Id;
  /** SHA-256 of the key, hex; null when the door is off for this agent. */
  keyHash: string | null;
  keyHint: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  lastClient: string | null;
  /** Conversation ids per outside app name, oldest first. */
  threads: Record<string, Id[]>;
}

export interface OutsideAccessRepo {
  get(botId: Id): OutsideAccessRow | undefined;
  /** A new key replaces the old one at once. */
  setKey(botId: Id, keyHash: string, keyHint: string): OutsideAccessRow;
  /** Off: the key stops working. What it did stays in Activity. */
  revoke(botId: Id): OutsideAccessRow | undefined;
  /** It came in: when, and as which app. */
  touch(botId: Id, client: string): void;
  setThreads(botId: Id, threads: Record<string, Id[]>): void;
}

export interface AutonomyGrantRepo {
  create(input: {
    botId: Id;
    fingerprint: string;
    actionClass: ActionClass;
    label: string;
    attendedOnly: boolean;
    grantedAt?: string;
    grantedBy?: string | null;
    expiresAt?: string | null;
    improvementId?: Id | null;
  }): AutonomyGrant;
  get(id: Id): AutonomyGrant | undefined;
  /** The live grant for exactly this shape, if any. */
  live(botId: Id, fingerprint: string, now?: number): AutonomyGrant | undefined;
  /** Newest first, live and revoked. */
  listByBot(botId: Id): AutonomyGrant[];
  /** Undefined when it was already revoked. */
  revoke(id: Id, reason: RevokeReason, at?: string): AutonomyGrant | undefined;
  use(id: Id): AutonomyGrant | undefined;
  /** Undo a person's own take-back ("Ask again" › Undo): only one revoked as `revoked`. */
  unrevoke(id: Id): AutonomyGrant | undefined;
  /** Live grants whose time is up. */
  due(now?: string): AutonomyGrant[];
}

/** What replays found (server/src/replay.ts). Written once, read back by id. */
export interface ReplayReportRepo {
  create(report: ReplayReport): ReplayReport;
  get(id: Id): ReplayReport | undefined;
  /** Newest first. */
  listByBot(botId: Id, limit?: number): ReplayReport[];
}

export interface ConnectorRepo {
  list(): Connector[];
  get(id: Id): Connector | undefined;
  require(id: Id): Connector;
  create(input: {
    kind: string;
    label: string;
    transport: Connector['transport'];
    config: Record<string, unknown>;
    credentialRef?: string | null;
    /** Who connected it, on a shared server. See `Connector.addedBy`. */
    addedBy?: string | null;
  }): Connector;
  /** Label, settings, credential pointer and who connected it. Status is the check's to write. */
  update(
    id: Id,
    patch: {
      label?: string;
      config?: Record<string, unknown>;
      credentialRef?: string | null;
      addedBy?: string | null;
    },
  ): Connector;
  setStatus(id: Id, status: Connector['status'], message?: string | null): Connector;
  /**
   * Write a check's verdict: status, message, outcome and time together, so a
   * row can never show a fresh outcome beside a stale message.
   */
  recordCheck(
    id: Id,
    check: {
      status: Connector['status'];
      message: string;
      outcome: NonNullable<Connector['checkOutcome']>;
      checkedAt?: string;
    },
  ): Connector;
  remove(id: Id): void;
}

export interface RoutineMissRepo {
  /** Unresolved misses, oldest first. */
  listOpen(): RoutineMiss[];
  get(id: Id): RoutineMiss | undefined;
  /**
   * Record missed times for a routine, or widen its open record. When one is
   * already open, only the times after its `lastAt` are added --
   * `occurrencesAfter` counts those -- so seeing the same absence twice does
   * not double it.
   */
  record(input: {
    routineId: Id;
    occurrences: number;
    firstAt: string;
    lastAt: string;
    detectedAt?: string;
    occurrencesAfter: (after: string) => number;
  }): RoutineMiss;
  /** Resolve an open miss. Undefined if it does not exist or is already resolved. */
  resolve(id: Id, resolution: 'dismissed' | 'caught_up'): RoutineMiss | undefined;
  /** The last time a scheduler for this workspace was alive. */
  checkedAt(): string | null;
  markChecked(at: string): void;
}

export interface WorkflowRunRepo {
  create(input: {
    routineId: Id;
    threadId: Id;
    dryRun: boolean;
    steps: WorkflowStep[];
    state: WorkflowStepState[];
  }): WorkflowRun;
  get(id: Id): WorkflowRun | undefined;
  require(id: Id): WorkflowRun;
  /** Status, state, steps and end time: everything that moves after creation. Omitted fields are kept. */
  save(run: Pick<WorkflowRun, 'id'> & Partial<Pick<WorkflowRun, 'status' | 'steps' | 'state' | 'endedAt'>>): WorkflowRun;
  /** A routine's workflow runs, newest first. */
  listByRoutine(routineId: Id, limit: number): WorkflowRun[];
  listByStatus(status: WorkflowRunStatus): WorkflowRun[];
  /** The newest workflow run in this thread, if the thread belongs to one. */
  forThread(threadId: Id): WorkflowRun | undefined;
}

/** Run history for the canvas (A2). Read-only views over run, message and trigger_event. */
export interface AutomationRunRepo {
  /** A routine's runs, newest first: one per workflow step for a workflow. */
  forRoutine(routineId: Id, limit: number): AutomationRun[];
  /** A trigger's events, newest first: the runs they started and the refusals. */
  forTrigger(triggerId: Id, limit: number): AutomationRun[];
}

export interface RoutineRepo {
  list(): Routine[];
  get(id: Id): Routine | undefined;
  require(id: Id): Routine;
  create(input: {
    botId: Id;
    name: string;
    instructionMd: string;
    toolAllowlist: string[];
    sourceThreadId?: Id | null;
    scheduleCron?: string | null;
    timezone?: string | null;
    postChannelId?: Id | null;
    /** Absent: 'ask', how every routine behaved before migration 38. */
    catchUp?: CatchUpPolicy;
    /** Already cleaned (core `cleanSteps`). Absent or empty: a one-step routine. */
    steps?: WorkflowStep[] | null;
  }): Routine;
  /**
   * `botId` is patchable -- a routine can move to another bot. `createdAt` is
   * not: when a row came into existence is a fact, and an editable audit trail
   * is not an audit trail.
   */
  update(id: Id, patch: Partial<Omit<Routine, 'id' | 'createdAt'>>): Routine;
  remove(id: Id): void;
  /** Enabled routines with a cron schedule. */
  scheduled(): Routine[];
  listByBot(botId: Id): Routine[];
}

export interface ArtifactRepo {
  listByRun(runId: Id): Artifact[];
  listByThread(threadId: Id): Artifact[];
  /** The files that render under one message bubble. */
  listByMessage(messageId: Id): Artifact[];
  /**
   * How many artifact rows point at this blob.
   *
   * Half of the answer to "is anything still using these bytes". The other
   * half is in the attachment table and the two share a directory, so a sweep
   * that reads one and deletes would take the other's files with it. Use
   * `Store.blobReferences` rather than this directly.
   */
  referenceCount(sha256: string): number;
  /**
   * Every artifact in the workspace, newest first, with the bot and thread it
   * came from -- the library. `kind` narrows by what the file is, `query`
   * matches name or title, case-insensitively.
   */
  listAll(opts: {
    kind?: 'documents' | 'files' | 'apps' | 'all';
    query?: string;
    botId?: Id;
    threadId?: Id;
    limit: number;
  }): Array<{ artifact: Artifact; botId: Id; threadId: Id }>;
  /**
   * The artifacts an agent in `threadId` may read in the Library tools,
   * newest first: those posted in that conversation and in every open one
   * (repos/readable.ts). Links and diffs are left out. `query` matches name
   * or title, case-insensitively.
   */
  listReadable(opts: { threadId: Id; query?: string; limit: number }): Array<{ artifact: Artifact; botId: Id; threadId: Id }>;
  get(id: Id): Artifact | undefined;
  /** Every version in this artifact's series, newest first. */
  versions(id: Id): Artifact[];
  /**
   * The versions of this artifact's series an agent in `threadId` may read,
   * newest first: the same boundary as `listReadable`. `versions` is the whole
   * series, and a series spans conversations (same agent, same name), so one
   * version can sit in a conversation that was archived since.
   */
  readableVersions(id: Id, opts: { threadId: Id }): Array<{ artifact: Artifact; threadId: Id }>;
  create(input: {
    runId: Id;
    messageId?: Id | null;
    kind: Artifact['kind'];
    title: string;
    uri?: string;
    name?: string;
    mediaType?: string;
    bytes?: number;
    sha256?: string;
    meta?: Record<string, unknown>;
    /** Join this series explicitly (a person's edit, a requested revision). */
    seriesId?: Id | null;
    author?: 'bot' | 'person';
  }): Artifact;
}

/** One model request, whatever made it. See migration 37. */
export interface ModelCallInput {
  source: ModelCallSource;
  botId?: Id | null;
  runId?: Id | null;
  stepId?: Id | null;
  model: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  tokensCacheWrite?: number;
  costUsd: number;
  costBasis: CostBasis;
  incomplete?: boolean;
}

export interface UsageRepo {
  /** Write one request to the ledger. Never edited afterwards. */
  record(input: ModelCallInput): void;
  /** Everything Spend shows that the run totals cannot: requests, cache tokens, side calls, bases. */
  since(sinceIso: string): {
    requests: number;
    incomplete: number;
    basis: Record<CostBasis, number>;
    byModel: SpendSummary['byModel'];
    chosen: SpendSummary['chosen'];
    days: SpendSummary['days'];
    requestsByBot: Map<Id, number>;
    /** Side calls (not turns): their cost by bot, and by kind. */
    sideByBot: Map<Id, number>;
    bySource: SpendSummary['bySource'];
  };
  /** What the Lobstack Gateway charged since then. */
  gatewaySince(sinceIso: string): number;
  /** Requests that went to a model somewhere else, a row per run and model. For the Privacy Report. */
  elsewhereSince(sinceIso: string): { botId: Id | null; runId: Id | null; model: string; requests: number; tokensIn: number; at: string }[];
  /** What side calls of one kind cost for one bot since an instant, in USD. The daily learning budget. */
  sideCostSince(
    botId: Id,
    source: Exclude<ModelCallSource, 'turn'> | readonly Exclude<ModelCallSource, 'turn'>[],
    sinceIso: string,
  ): number;
}

/** A proposal as it is stored (repos/improvements.ts). */
export interface NewImprovement {
  /** Null only for a taste for the person, across bots. */
  botId: Id | null;
  scope: MemoryScope;
  scopeId: string | null;
  kind: ImprovementKind;
  targetId?: Id | null;
  beforeText?: string | null;
  afterText: string;
  rationale?: string;
  evidence: EvidenceRef[];
  confidence: number;
  source: ImprovementSource;
  /** Only for the taste migration and tests. */
  createdAt?: string;
}

/**
 * Improvements (bots that learn, step 2; migration 43). See
 * repos/improvements.ts and core/src/improvements.ts.
 */
export interface ImprovementRepo {
  get(id: Id): Improvement | undefined;
  propose(p: NewImprovement): Improvement;
  /** Newest decision or proposal first. `botId: null` is the person's taste. */
  list(filter?: { botId?: Id | null; statuses?: readonly ImprovementStatus[]; kinds?: readonly ImprovementKind[]; scope?: MemoryScope; limit?: number }): Improvement[];
  /** Proposals waiting, by bot. */
  countProposed(opts?: { excludeKinds?: readonly ImprovementKind[] }): Record<Id, number>;
  /** Proposed → a decision, once. Undefined when it was already decided. */
  decide(id: Id, status: 'kept' | 'edited' | 'rejected', opts: { afterText?: string; decidedBy: string; appliedRef?: string | null }): Improvement | undefined;
  /** Kept or edited → undone. Undefined when it was not kept. */
  markUndone(id: Id): Improvement | undefined;
  /** Put a replay test's result on a card (bots that learn, the join). */
  setReplay(id: Id, summary: ReplaySummary): Improvement | undefined;
  /** Every proposal made before `beforeIso` and still waiting becomes expired. Returns them. */
  expire(beforeIso: string): Improvement[];
}

export interface ComputerActionRepo {
  record(input: {
    runId?: Id | null;
    botId?: Id | null;
    tool: ComputerAction['tool'];
    app?: string;
    detail?: Record<string, unknown>;
    outcome: ComputerAction['outcome'];
    error?: string | null;
    approvalId?: Id | null;
    beforeSha?: string | null;
    afterSha?: string | null;
  }): ComputerAction;
  /** Newest first. */
  list(filter?: { runId?: Id; limit?: number }): ComputerAction[];
  /** How many looks and touches went ahead since an instant. */
  countSince(sinceIso: string): number;
}

export interface FeedbackRepo {
  record(input: {
    kind: FeedbackKind;
    botId?: Id | null;
    messageId?: Id | null;
    artifactId?: Id | null;
    jobId?: Id | null;
    /** The run it is about. Absent: worked out from what it points at (`resolveFeedbackRun`). */
    runId?: Id | null;
    text?: string;
    before?: string;
    after?: string;
  }): FeedbackEvent;
  get(id: Id): FeedbackEvent | undefined;
  /** Oldest first, the newest `limit`. `botId: null` is events with no bot. */
  list(filter?: { botId?: Id | null; unread?: boolean; limit?: number; ids?: Id[]; kinds?: readonly FeedbackKind[]; runId?: Id }): FeedbackEvent[];
  markRead(ids: Id[]): void;
  propose(p: ProposedTaste): TasteProposal;
  proposal(id: Id): TasteProposal | undefined;
  /** Newest first. */
  proposals(filter?: { botId?: Id; scope?: 'bot' | 'user'; status?: TasteStatus }): TasteProposal[];
  /** Proposed → kept or dismissed, once. Undefined when it was already decided. */
  decide(id: Id, status: 'kept' | 'dismissed', opts?: { text?: string; memoryId?: Id }): TasteProposal | undefined;
  /** Every preference ever proposed, by `tasteKey`, so none is proposed twice. */
  keys(): Set<string>;
}

/**
 * Run outcomes and the per-bot daily scorecard (migration 42). See
 * repos/scores.ts and core/src/outcomes.ts.
 */
export interface ScoreRepo {
  /**
   * Work a run's outcome out again from its rows, store it if it changed, and
   * recount the bot's day it ended on. Undefined for a run that does not exist.
   */
  settle(runId: Id, now?: ScoreIsoDate): { botId: Id; outcome: RunOutcome | null; changed: boolean } | undefined;
  /**
   * Every ended run with no outcome yet -- waiting on an answer -- settled
   * again: answered since, or past the day it is given. One thread's, or all.
   * Returns the bots whose scorecard changed.
   */
  settlePending(now?: ScoreIsoDate, threadId?: Id | null): Id[];
  /** Recount one bot's day from the source rows. Null when the day has nothing in it. */
  rollDay(botId: Id, day: DayKey): BotScoreDay | null;
  /** A bot's days, `from` to `to` inclusive, oldest first. */
  days(botId: Id, from: DayKey, to: DayKey): BotScoreDay[];
  /** A bot's most recently ended runs (not dry runs), newest first. */
  recentRuns(botId: Id, limit?: number): ScoredRun[];
  /** Every feedback link, outcome and day, again from the source rows. */
  rebuild(now?: ScoreIsoDate): { runs: number; days: number };
}

/**
 * The rows Performance is worked out from (core/src/metrics.ts), and the
 * record of every answer given to a delegated job (migration 47). See
 * repos/metrics.ts.
 */
export interface MetricsRepo {
  /** Everything that ended or was decided since `fromIso`, for one bot or all (null). Dry runs left out. */
  input(fromIso: string, botId: Id | null): MetricsInput;
  /** A person answered a job's plan or its result. */
  recordJobDecision(input: {
    jobId: Id;
    botId: Id;
    stage: JobDecisionStage;
    action: JobDecisionAction;
    at?: string;
  }): JobDecision;
}

export interface PaymentRepo {
  wallet(botId: Id, network: string): BotWallet | null;
  createWallet(input: { botId: Id; network: string; address: string; rules: SpendingRules }): BotWallet;
  setRules(botId: Id, network: string, rules: SpendingRules): BotWallet;
  record(input: {
    botId: Id;
    runId: Id | null;
    kind: ChainPaymentKind;
    network: string;
    asset: string;
    amount: string;
    amountUsd: number;
    from: string;
    payTo: string;
    host: string | null;
    unattended: boolean;
    status: ChainPaymentStatus;
    plan: PaymentPlanDetail;
  }): ChainPayment;
  get(id: Id): ChainPayment | null;
  setStatus(id: Id, status: ChainPaymentStatus, extra?: { txHash?: string | null; verification?: string | null }): ChainPayment;
  /**
   * Move a payment out of `planned`, once. Returns null when it is no longer
   * `planned` (someone else took it), so two sends of one plan cannot both go.
   */
  claim(
    id: Id,
    status: ChainPaymentStatus,
    extra?: {
      txHash?: string | null;
      verification?: string | null;
      /** Whether a scheduled run is sending it, which may differ from who planned it. */
      unattended?: boolean;
      /** The nonce it was signed with, kept in the plan. */
      nonce?: number;
    },
  ): ChainPayment | null;
  /**
   * The payment that holds this transaction hash, if any: one that is not `failed` first, since a failed one may never have gone out.
   * Hashes are kept in lower case and found whatever case they are asked for in (a facilitator may send mixed case).
   */
  byTxHash(txHash: string): ChainPayment | null;
  listByBot(botId: Id, limit?: number): ChainPayment[];
  listSince(botId: Id, sinceIso: string): ChainPayment[];
  /** Whether any agent here has paid this address, apart from the one payment named. */
  paidBefore(payTo: string, except: Id): boolean;
  listByRun(runId: Id): ChainPayment[];
}

export interface JobRepo {
  get(id: Id): Job | undefined;
  /** The job a thread is the working thread of. */
  forThread(threadId: Id): Job | undefined;
  list(filter?: { originThreadId?: Id; botId?: Id; open?: boolean; limit?: number }): Job[];
  create(input: {
    title: string;
    brief: string;
    ownerBotId: Id;
    threadId: Id;
    originThreadId?: Id | null;
    origin: JobOrigin;
    fromBotId?: Id | null;
    status?: JobStatus;
    autoApprovePlan?: boolean;
  }): Job;
  setOriginMessage(id: Id, messageId: Id): Job;
  /**
   * Change status, if the rules allow it (`canMoveJob`), with what the move
   * carries. Throws `JobMoveError` otherwise.
   */
  move(
    id: Id,
    to: JobStatus,
    extra?: { resultSummary?: string | null; reviewNote?: string | null; plan?: JobPlan | null; force?: boolean },
  ): Job;
  setPlan(id: Id, plan: JobPlan | null): Job;
}

export interface HistoryRepo {
  /** Messages and conversation titles matching free text. Decisions first. */
  search(text: string, opts?: HistorySearch): HistoryHit[];
  /** The engine session a bot holds in a thread, or null. One per (thread, bot). */
  sessionFor(threadId: Id, botId: Id): string | null;
  setSession(threadId: Id, botId: Id, sessionId: string | null): void;
  /**
   * What this engine session has read from outside (core taint.ts), or null.
   * Only for the session id given: a session the pair no longer holds has none.
   */
  taintFor(threadId: Id, botId: Id, sessionId: string): string | null;
  /**
   * Record it for the pair's session. Written with the session id, so a row
   * that holds another session is left alone; a row not there yet is made.
   */
  setTaint(threadId: Id, botId: Id, sessionId: string, taint: string | null): void;
  /** Forget every session id (the engine was replaced). Returns how many. */
  clearSessions(): number;
  markDecision(messageId: Id, decided: boolean): Message;
  /**
   * Clear the words of every conversation idle longer than `days`: messages,
   * prompts, tool arguments and results. Costs, runs and files stay. Returns
   * the cleared thread ids.
   */
  clearOlderThan(days: number, now?: Date): Id[];
}

export interface NewMemoryItem {
  scope: MemoryScope;
  scopeId: string;
  text: string;
  kind?: MemoryKind;
  source?: string;
  sourceRef?: string | null;
  pinned?: boolean;
  expiresAt?: string | null;
  /** From a kept improvement (migration 43): how sure it was, and what it was learned from. */
  confidence?: number | null;
  evidence?: EvidenceRef[] | null;
}

export interface MemoryRepo {
  get(id: string): MemoryItem | undefined;
  list(filter?: { scope?: MemoryScope; scopeId?: string; kind?: MemoryKind; includeForgotten?: boolean }): MemoryItem[];
  /** For a text-backed scope the line is appended to its text too. */
  create(input: NewMemoryItem, actor: MemoryActor, runId?: string | null): MemoryItem;
  /** `from`: what made the change (a kept improvement), carried onto its event. */
  edit(id: string, text: string, actor: MemoryActor, runId?: string | null, from?: { source?: string | null; sourceRef?: string | null }): MemoryItem;
  setPinned(id: string, pinned: boolean, actor: MemoryActor): MemoryItem;
  setKind(id: string, kind: MemoryKind, actor: MemoryActor): MemoryItem;
  forget(id: string, actor: MemoryActor, runId?: string | null, from?: { source?: string | null; sourceRef?: string | null }): MemoryItem;
  restore(id: string, actor: MemoryActor, from?: { source?: string | null; sourceRef?: string | null }): MemoryItem;
  /** The items recalled for a run (their 'use' events). */
  usedInRun(runId: string): MemoryItem[];
  /** Line the items of a text-backed scope up with its text as it is now. */
  reconcileText(scope: MemoryScope, scopeId: string, md: string, actor: MemoryActor, opts?: { source?: string; runId?: string | null }): void;
  /** Full-text search within the given scopes. */
  search(text: string, opts: { scopes: Array<{ scope: MemoryScope; scopeId: string }>; limit?: number }): RecallHit[];
  events(itemId: string): MemoryEvent[];
  /**
   * Note that items reached a prompt. `quiet` counts the use without an event:
   * the system prompt carries every note that fits on every session, and an
   * event for each would bury the ones that matter (recalled for one turn).
   */
  recordUse(ids: readonly string[], actor: MemoryActor, runId?: string | null, opts?: { quiet?: boolean }): void;
  recordExport(ids: readonly string[], actor: MemoryActor): void;
}

export interface Store {
  readonly workspace: WorkspaceRepo;
  readonly bots: BotRepo;
  readonly channels: ChannelRepo;
  readonly threads: ThreadRepo;
  readonly messages: MessageRepo;
  readonly attachments: AttachmentRepo;
  readonly runs: RunRepo;
  readonly steps: StepRepo;
  readonly toolCalls: ToolCallRepo;
  readonly approvals: ApprovalRepo;
  readonly connectors: ConnectorRepo;
  readonly repos: RepoRepo;
  readonly triggers: TriggerRepo;
  readonly skills: SkillRepo;
  readonly replayReports: ReplayReportRepo;
  readonly trust: TrustRepo;
  readonly grants: AutonomyGrantRepo;
  readonly folderGrants: FolderGrantRepo;
  readonly alarms: AlarmRepo;
  readonly careful: CarefulRepo;
  /** The desktop's workspaces (migration 71). */
  readonly spaces: SpaceRepo;
  /** Apps outside Lobstack using an agent (migration 61). See repos/outsideAccess.ts. */
  readonly outsideAccess: OutsideAccessRepo;
  /** Install-to-first-answer's two moments (migration 54). */
  readonly milestones: MilestoneRepo;
  /** Account sync's local bookkeeping (migration 58). See repos/sync.ts. */
  readonly syncOutbox: SyncOutboxRepo;
  readonly syncItems: SyncItemRepo;
  readonly syncMeta: SyncMetaRepo;
  readonly routines: RoutineRepo;
  readonly routineMisses: RoutineMissRepo;
  /** Workflow runs (migration 38). See repos/workflowRuns.ts and core/src/canvas.ts. */
  readonly workflowRuns: WorkflowRunRepo;
  /** Run history per routine and trigger, for the canvas. See repos/automationRuns.ts. */
  readonly automationRuns: AutomationRunRepo;
  readonly artifacts: ArtifactRepo;
  /** A conversation, a piece at a time (threadPage.ts). */
  threadPage(threadId: Id, ask: PageAsk): ThreadPage;
  readonly tables: TableRepo;
  /** Memory items for this workspace's bots, knowledge and threads. See repos/memory.ts. */
  readonly memory: MemoryRepo;
  /** Search over past conversations, per-bot sessions, decisions, retention. See repos/history.ts. */
  readonly history: HistoryRepo;
  /** Delegated jobs. See repos/jobs.ts and core/src/jobs.ts. */
  readonly jobs: JobRepo;
  /** Bot wallets and their payments (migration 40). See repos/payments.ts and core/src/payments.ts. */
  readonly payments: PaymentRepo;
  /** Feedback events and taste proposals (E7). See repos/feedback.ts and core/src/taste.ts. */
  readonly feedback: FeedbackRepo;
  /** The desktop action audit (E8.3). See repos/computer.ts and core/src/computer.ts. */
  readonly computerActions: ComputerActionRepo;
  /** The request ledger (migration 37): every model request, turns and side calls. */
  readonly usage: UsageRepo;
  /** Run outcomes and each bot's daily scorecard (migration 42). See repos/scores.ts. */
  readonly scores: ScoreRepo;
  /** Performance's rows, and job decisions (migration 47). See repos/metrics.ts. */
  readonly metrics: MetricsRepo;
  /** Proposals with evidence, and what became of each (migration 43). See repos/improvements.ts. */
  readonly improvements: ImprovementRepo;
  /** Deleting an agent or a team with everything it holds. See repos/erase.ts. */
  readonly erase: EraseRepo;

  /**
   * How many rows -- in EITHER table -- still point at this blob.
   *
   * Attachments and artifacts share one content-addressed directory, so this
   * is the only safe question to ask before deleting bytes. Nothing sweeps
   * today, which is exactly why this has to exist now: the first sweep anybody
   * writes will reach for a per-table count, and a per-table count is how one
   * feature deletes the other's files.
   */
  blobReferences(sha256: string): number;

  /** Presence for every non-archived bot. Cheap enough to recompute per event. */
  presence(): BotPresence[];
  /** Month-to-date spend, grouped by bot and by model. */
  spendSummary(): SpendSummary;
  /** Run a set of writes in one transaction. */
  tx<T>(fn: () => T): T;
  close(): void;
}

export type EraseTarget = { botId: Id } | { channelId: Id } | { spaceId: Id };
/** What was deleted, for what is kept outside the database. */
export interface Erased {
  runs: Id[];
  threads: Id[];
  /** Conversations that stay, with what it said taken out. */
  touched: Id[];
  /** Files no row points at any more, by their sha256. */
  blobs: string[];
  synced: Array<{ kind: string; id: Id }>;
  /** What each engine calls the conversations that went. */
  sessions: string[];
}
export interface EraseRepo {
  holds(target: EraseTarget): Omit<DataHolds, 'money'>;
  /** Agents and teams removed before removing deleted anything: hidden, their data still here. */
  /** Everything in this database, for deleting the whole computer it belongs to. */
  everything(): Omit<ComputerHolds, 'stuck'>;
  leftovers(): DataLeftovers;
  erase(target: EraseTarget): Erased;
}

export interface OpenStoreOptions {
  /** Absolute path to the SQLite file, or ':memory:' for tests. */
  file: string;
  /** Name used when the database is created empty. */
  workspaceName?: string;
  /** Lobstack's folder was renamed: paths kept in the database are written the new way. */
  moved?: { from: string; to: string };
}

/**
 * The workspace's tables. Every write is checked here -- names, types, the
 * caps in TABLE_LIMITS -- so a person, a CSV import and a bot all meet the same
 * rules, and a refusal is a `TableError` whose message can be shown as is.
 */
export interface TableRepo {
  list(): DataTable[];
  get(id: Id): DataTable | undefined;
  require(id: Id): DataTable;
  /** By id, or by name ignoring case -- which is how a bot names one. */
  find(idOrName: string): DataTable | undefined;
  create(input: {
    name: string;
    description?: string;
    columns?: Array<{ name: string; type: ColumnType; options?: string[] }>;
    /** "person", or the bot's name. */
    createdBy: string;
  }): DataTable;
  update(id: Id, patch: { name?: string; description?: string }): DataTable;
  remove(id: Id): void;
  addColumn(id: Id, input: { name: string; type: ColumnType; options?: string[] }): DataTable;
  updateColumn(id: Id, columnId: Id, patch: { name?: string; options?: string[] }): DataTable;
  removeColumn(id: Id, columnId: Id): DataTable;

  rows(tableId: Id): TableRow[];
  row(tableId: Id, rowId: Id): TableRow | undefined;
  /** Cells keyed by column id or name, coerced to each column's type. All or nothing. */
  addRows(tableId: Id, rows: ReadonlyArray<Record<string, unknown>>): TableRow[];
  /** Merges the given cells into each row. All or nothing. */
  updateRows(tableId: Id, updates: ReadonlyArray<{ rowId: Id; cells: Record<string, unknown> }>): TableRow[];
  removeRows(tableId: Id, rowIds: readonly Id[]): number;

  /** Who may use a table. */
  accessFor(tableId: Id): TableAccess[];
  /** Which tables a bot may use. */
  accessOf(botId: Id): TableAccess[];
  /** `null` takes access away. */
  setAccess(tableId: Id, botId: Id, mode: TableAccessMode | null): TableAccess[];
}
