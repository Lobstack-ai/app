/**
 * The store's public surface.
 *
 * Written before the implementation so the daemon can be built against it in
 * parallel. Everything is synchronous: better-sqlite3 is synchronous, the
 * daemon is single-process, and pretending otherwise would add ceremony
 * without adding concurrency.
 */

import type {
  Approval,
  ApprovalState,
  BaselineReason,
  Artifact,
  Bot,
  BotPresence,
  Channel,
  Connector,
  Id,
  Message,
  ModelSpend,
  Routine,
  Run,
  RunStatus,
  SpendSummary,
  Step,
  Thread,
  ToolCall,
  Workspace,
} from '@harness/core';

/**
 * Settings a user chooses, as opposed to ones the operator passes on the
 * command line. Strings only, and never a secret -- see `settings.ts`.
 */
export interface SettingRepo {
  get(key: string): string | null;
  /** An empty or null value clears the key, restoring the shipped default. */
  set(key: string, value: string | null): void;
}

export interface WorkspaceRepo {
  get(): Workspace;
  update(patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd'>>): Workspace;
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
    modelPolicy?: Bot['modelPolicy'];
  }): Bot;
  /**
   * `updatedAt` is store-managed and therefore not patchable: a caller that
   * passed one would be silently overwritten, which is the same silent no-op
   * as dropping the field.
   */
  update(id: Id, patch: Partial<Omit<Bot, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>>): Bot;
  archive(id: Id): void;
  /** Append a line to the bot's durable memory. Used by the `remember` tool. */
  appendProfile(id: Id, line: string): Bot;
}

export interface ChannelRepo {
  list(): Channel[];
  get(id: Id): Channel | undefined;
  require(id: Id): Channel;
  create(input: { kind: Channel['kind']; name: string; memberBotIds: Id[] }): Channel;
  setMembers(id: Id, memberBotIds: Id[]): Channel;
  /** The DM channel for a bot, created on demand. */
  dmFor(botId: Id, botName: string): Channel;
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
  /** Threads that have a live runtime session, for rehydration on boot. */
  withRuntimeSessions(): Thread[];
}

export interface MessageRepo {
  listByThread(threadId: Id): Message[];
  get(id: Id): Message | undefined;
  create(input: {
    threadId: Id;
    authorKind: Message['authorKind'];
    authorId: string;
    bodyMd: string;
    handoffFromBotId?: Id | null;
  }): Message;
  setBody(id: Id, bodyMd: string): Message;
  appendBody(id: Id, chunk: string): Message;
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
  }): Run;
  setStatus(id: Id, status: RunStatus, error?: string | null): Run;
  /** `costUsd: null` records an unpriced call rather than a free one. */
  addUsage(
    id: Id,
    u: {
      tokensIn: number;
      tokensOut: number;
      tokensCached: number;
      costUsd: number | null;
      savingsUsd?: number | null;
    },
  ): Run;
  finish(id: Id, status: Extract<RunStatus, 'done' | 'failed' | 'cancelled'>, error?: string | null): Run;
  /** Runs that are running or awaiting approval. Drives presence. */
  active(): Run[];
  /** Month-to-date spend by bot. */
  spendByBot(sinceIso: string): Array<{ botId: Id; usd: number; runs: number }>;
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
  /**
   * Fill in a step as it finishes.
   *
   * An omitted `costUsd` leaves the column alone; an explicit `null` is the
   * statement "this call could not be priced" and is stored as such.
   */
  complete(
    id: Id,
    u: {
      tokensIn?: number;
      tokensOut?: number;
      tokensCached?: number;
      costUsd?: number | null;
      latencyMs?: number;
      summary?: string;
      servedModel?: string | null;
      requestedModel?: string | null;
      savingsUsd?: number | null;
      baselineReason?: BaselineReason | null;
      baselineModel?: string | null;
      priced?: boolean | null;
      requestId?: string | null;
    },
  ): Step;
  /** Spend by the model that served the call -- where the money went. */
  spendByModel(sinceIso: string): ModelSpend[];
  /** Spend by the model that was asked for -- what the policy requested. */
  spendByRequestedModel(sinceIso: string): ModelSpend[];
  /** Period totals that decide what the small print under a spend figure says. */
  receiptTotals(sinceIso: string): {
    meteredUsd: number;
    unpricedCalls: number;
    savingsUsd: number;
    hasCeilingBaseline: boolean;
  };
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
  }): ToolCall;
  complete(id: Id, input: { ok: boolean; result: unknown }): ToolCall;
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
  create(input: Omit<Approval, 'id' | 'state' | 'decidedAt' | 'createdAt' | 'rememberRule'>): Approval;
  decide(id: Id, state: Exclude<ApprovalState, 'pending'>, rememberRule?: string | null): Approval;
  /** Rules the user granted with "always allow", scoped to a bot. */
  rememberedRules(botId: Id): Set<string>;
  countPendingByBot(): Map<Id, number>;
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
  }): Connector;
  setStatus(id: Id, status: Connector['status'], message?: string | null): Connector;
  remove(id: Id): void;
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
}

export interface ArtifactRepo {
  listByRun(runId: Id): Artifact[];
  listByThread(threadId: Id): Artifact[];
  create(input: {
    runId: Id;
    kind: Artifact['kind'];
    title: string;
    uri: string;
    meta?: Record<string, unknown>;
  }): Artifact;
}

export interface Store {
  readonly workspace: WorkspaceRepo;
  readonly bots: BotRepo;
  readonly channels: ChannelRepo;
  readonly threads: ThreadRepo;
  readonly messages: MessageRepo;
  readonly runs: RunRepo;
  readonly settings: SettingRepo;
  readonly steps: StepRepo;
  readonly toolCalls: ToolCallRepo;
  readonly approvals: ApprovalRepo;
  readonly connectors: ConnectorRepo;
  readonly routines: RoutineRepo;
  readonly artifacts: ArtifactRepo;

  /** Presence for every non-archived bot. Cheap enough to recompute per event. */
  presence(): BotPresence[];
  /** Month-to-date spend, grouped by bot and by model. */
  spendSummary(): SpendSummary;
  /** Run a set of writes in one transaction. */
  tx<T>(fn: () => T): T;
  close(): void;
}

export interface OpenStoreOptions {
  /** Absolute path to the SQLite file, or ':memory:' for tests. */
  file: string;
  /** Name used when the database is created empty. */
  workspaceName?: string;
}
