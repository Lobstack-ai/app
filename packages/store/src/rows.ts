/**
 * Row <-> domain mappers.
 *
 * The only place in the package that knows SQLite's storage conventions:
 * snake_case columns, INTEGER 0/1 for booleans, JSON in TEXT for arrays and
 * objects. Every JSON.parse and JSON.stringify in the store lives here.
 *
 * Parsing is defensive on purpose. This database sits in a user's home
 * directory, gets synced, gets hand-edited, and occasionally gets truncated by
 * a hard power-off. A corrupt column should degrade one field to a sane
 * default, not take down the whole app on read.
 */

import {
  DEFAULT_LEARNING_BUDGET_USD,
  DEFAULT_MEMORY_BUDGET_CHARS,
  DEFAULT_MODEL_POLICY,
  DISPATCH_REFUSALS,
  type Approval,
  type ApprovalKind,
  type ApprovalState,
  type Artifact,
  type ArtifactKind,
  type RouteDecision,
  type Relay,
  type MessageAsk,
  type RelayHold,
  type RelayState,
  type RelayStepStatus,
  type AuthorKind,
  type BaselineReason,
  type CostBasis,
  type Bot,
  type ApprovalPolicy,
  type BriefItem,
  type Channel,
  type ChannelBrief,
  type ChannelKind,
  type Connector,
  type ConnectorStatus,
  type ConnectorCheckOutcome,
  type Attachment,
  type AttachmentKind,
  type ConnectorTransport,
  type DispatchRefusal,
  type Message,
  type ModelPolicy,
  type Initiator,
  type Repo,
  type RepoState,
  type Routine,
  type Run,
  type RunStatus,
  type Skill,
  type SkillSource,
  type SkillVersion,
  type SkillVersionSource,
  type Step,
  type StepKind,
  type Thread,
  type ThreadStatus,
  type ToolCall,
  type Workspace,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowStepState,
  CATCH_UP_POLICIES,
  sanitizeApprovalRules,
  sanitizeToolsOff,
  type ApprovalRule,
} from '@harness/core';

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

export function boolToInt(v: boolean): number {
  return v ? 1 : 0;
}

export function intToBool(v: unknown): boolean {
  return v === 1 || v === true || v === '1';
}

function nullableBool(v: unknown): boolean | null {
  if (v === null || v === undefined) return null;
  return intToBool(v);
}

function nullableBoolToInt(v: boolean | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  return boolToInt(v);
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function nullableStr(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/**
 * A REAL column that is allowed to be absent.
 *
 * Distinct from `num`, which floors a missing value at 0. A saving of zero and
 * an engine that reports no saving are different facts, and collapsing them
 * here is what makes a UI print "saved $0.00".
 */
function nullableNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Anything else in the column -- an older build, a hand edit -- reads as unnamed. */
/** Null for a step that is not a model call, and for any step from before v27. */
function toCostBasis(v: unknown): CostBasis | null {
  return v === 'metered' || v === 'estimated' || v === 'unpriced' || v === 'local' ? v : null;
}

function baselineReason(v: unknown): BaselineReason | null {
  return v === 'named' || v === 'plan_ceiling' ? v : null;
}

/** Stringify a value for a JSON TEXT column. Undefined and cycles become '{}'. */
export function toJsonText(value: unknown, fallback = '{}'): string {
  if (value === undefined) return fallback;
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' ? text : fallback;
  } catch {
    return fallback;
  }
}

function parseJson(v: unknown): unknown {
  if (typeof v !== 'string' || v.length === 0) return undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}

/** A JSON TEXT column expected to hold an array of strings. Garbage -> []. */
export function parseStringArray(v: unknown): string[] {
  const parsed = parseJson(v);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((x): x is string => typeof x === 'string');
}

/** A JSON TEXT column expected to hold an object. Garbage -> {}. */
export function parseObject(v: unknown): Record<string, unknown> {
  const parsed = parseJson(v);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

/** A model policy column. Anything missing falls back to the shipped default. */
export function parseModelPolicy(v: unknown): ModelPolicy {
  const o = parseObject(v);
  const primary = typeof o['primary'] === 'string' ? o['primary'] : DEFAULT_MODEL_POLICY.primary;
  const light = typeof o['light'] === 'string' ? o['light'] : DEFAULT_MODEL_POLICY.light;
  const heavy = typeof o['heavy'] === 'string' ? o['heavy'] : undefined;
  return heavy === undefined ? { primary, light } : { primary, light, heavy };
}

/**
 * Coerce a TEXT column holding a closed union. An unknown value becomes the
 * fallback rather than being handed to the UI as an impossible state.
 */
function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

const APPROVAL_POLICIES = ['ask_always', 'ask_on_write', 'auto'] as const;
const CHANNEL_KINDS = ['dm', 'channel'] as const;
const THREAD_STATUSES = ['open', 'archived'] as const;
const AUTHOR_KINDS = ['human', 'bot', 'system'] as const;
const RUN_STATUSES = [
  'queued',
  'running',
  'awaiting_approval',
  'done',
  'failed',
  'blocked',
  'cancelled',
] as const;
const STEP_KINDS = ['think', 'tool', 'message', 'error', 'plan'] as const;
const APPROVAL_STATES = ['pending', 'granted', 'denied', 'expired'] as const;
/*
 * Every `ApprovalKind`. A kind missing here is read back as 'other' -- which is
 * what happened to `artifact` since it was added, and would have happened to
 * `trigger`, quietly dropping the one field a trigger card is drawn from.
 */
const APPROVAL_KINDS = [
  'read',
  'write',
  'shell',
  'mcp',
  'url',
  'artifact',
  'trigger',
  'memory',
  'computer',
  'payment',
  'setup',
  'login',
  'files',
  'custom_tool',
  'other',
] as const satisfies readonly ApprovalKind[];
const _everyApprovalKind: (typeof APPROVAL_KINDS)[number] = null as unknown as ApprovalKind;
void _everyApprovalKind;
const CONNECTOR_TRANSPORTS = ['stdio', 'http'] as const;
const CONNECTOR_STATUSES = ['unconfigured', 'ready', 'error'] as const;
const CONNECTOR_CHECK_OUTCOMES = ['reachable', 'auth_failed', 'unreachable', 'misconfigured'] as const;
const ARTIFACT_KINDS = ['file', 'link', 'diff', 'table', 'app'] as const;

/* ------------------------------------------------------------------ */
/* Row shapes                                                          */
/* ------------------------------------------------------------------ */

export interface WorkspaceRow {
  id: string;
  name: string;
  knowledge_md: string;
  memory_budget_chars: number;
  logo: string | null;
  bill_to: string | null;
  /** Migration 30. Null keeps conversations forever. */
  history_retention_days?: number | null;
  astac_runs_days?: number | null;
  /** Migration 34. */
  route_with_model?: number | null;
  /** Migration 36. */
  labs_desktop?: number | null;
  desktop_apps_json?: string | null;
  labs_payments?: number | null;
  /** Migration 42. Absent (before it) reads as on, its default. */
  labs_learning?: number | null;
  /** Migration 43. Absent reads as on, its default. */
  labs_learning_improvements?: number | null;
  labs_learning_autonomy?: number | null;
  /** Migration 49. JSON of RoutingConstraints; null for none. */
  routing_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotRow {
  id: string;
  workspace_id: string;
  name: string;
  role: string;
  system_prompt: string;
  profile_md: string;
  model_policy: string;
  connector_ids: string;
  skill_ids: string;
  approval_policy: string;
  budget_usd: number;
  repo_id: string | null;
  avatar: string | null;
  bill_to: string | null;
  archived: number;
  /** Migration 31. */
  thinking_default?: string | null;
  /** Migration 43. */
  learning_enabled?: number | null;
  learning_budget_usd?: number | null;
  autonomy_enabled?: number | null;
  /** Migration 49. JSON of BotRouting; null for none. */
  routing_json?: string | null;
  /** Migration 60. An outside agent's `acp:<id>`; null for the workspace's runtime. */
  runtime?: string | null;
  /** Migration 48. JSON lists; absent on a database from before it. */
  approval_rules?: string | null;
  tools_off?: string | null;
  /** Migration 63. JSON of AgentAccess; null for the default. */
  access_json?: string | null;
  paused?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ChannelRow {
  id: string;
  workspace_id: string;
  kind: string;
  name: string;
  member_bot_ids: string;
  archived: number;
  created_at: string;
  /** Migration 52; absent on a row from before it. */
  purpose?: string | null;
  brief_json?: string | null;
  lead_bot_id?: string | null;
  proactive?: number | null;
  digest_routine_id?: string | null;
  plays_json?: string | null;
}

export interface ThreadRow {
  id: string;
  channel_id: string;
  title: string;
  runtime_session_id: string | null;
  bot_id: string;
  status: string;
  created_at: string;
  last_active_at: string;
  skill_hint_dismissed_at: string | null;
  /** Migration 30; absent on a row read by an older query. */
  cleared_at?: string | null;
}

export interface MessageRow {
  id: string;
  thread_id: string;
  author_kind: string;
  author_id: string;
  body_md: string;
  handoff_from_bot_id: string | null;
  asked_bot_id: string | null;
  refusal_reason: string | null;
  refusal_bot_id: string | null;
  parent_id: string | null;
  trigger_depth: number;
  created_at: string;
  /** Migration 30. Read only; set by `history.markDecision`. */
  decided_at?: string | null;
  /** Migration 32. */
  job_id?: string | null;
  /** Migration 34. JSON of a RouteDecision; set by `messages.setRoute`. */
  route_json?: string | null;
  /** Migration 50. JSON of a Relay; set by `messages.setRelay`. */
  relay_json?: string | null;
  /** Migration 51. JSON of a MessageAsk; set by `messages.setAsk`. */
  ask_json?: string | null;
  /** Migration 52. The lead's message a team-run part belongs to. */
  part_of?: string | null;
}

export interface AttachmentRow {
  id: string;
  message_id: string;
  kind: string;
  name: string;
  media_type: string;
  bytes: number;
  sha256: string;
  created_at: string;
}

export interface RunRow {
  id: string;
  message_id: string;
  thread_id: string;
  bot_id: string;
  status: string;
  prompt: string;
  error: string | null;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  /** Migration 37. */
  tokens_cache_write?: number;
  cost_usd: number;
  started_at: string;
  ended_at: string | null;
  routine_id: string | null;
  initiator: string;
  started_by: string | null;
  client: string | null;
  /** Migration 31. */
  effort?: string | null;
  /** Migration 38. */
  workflow_run_id?: string | null;
  /** Migration 39. */
  dry_run?: number;
  /** Migration 42. */
  outcome?: string | null;
  /** Migration 49. JSON of RouteInfo. */
  route_json?: string | null;
}

export interface StepRow {
  id: string;
  run_id: string;
  ordinal: number;
  kind: string;
  summary: string;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  /** Migration 37. */
  tokens_cache_write?: number;
  cost_usd: number;
  savings_usd: number | null;
  baseline_model: string | null;
  baseline_reason: string | null;
  baseline_cost_usd: number | null;
  cost_basis: string | null;
  latency_ms: number;
  created_at: string;
  /** Migration 31. */
  reasoning?: string | null;
  /** Migration 36. */
  screenshot_sha?: string | null;
}

export interface ToolCallRow {
  id: string;
  step_id: string;
  run_id: string;
  server: string;
  tool: string;
  args_json: string;
  result_json: string | null;
  is_read_only: number;
  ok: number | null;
  injection_json: string | null;
  created_at: string;
  /** Migration 39. */
  simulated?: number;
  /** Migration 43. */
  trust?: string | null;
  /** Migration 56. */
  arg_check?: string | null;
}

export interface ApprovalRow {
  id: string;
  run_id: string;
  thread_id: string;
  bot_id: string;
  request_id: string;
  kind: string;
  intention: string;
  target: string;
  detail: string;
  detail_json: string | null;
  state: string;
  initiator: string;
  decided_by: string | null;
  started_by: string | null;
  decided_by_name: string | null;
  decided_via?: string | null;
  decided_via_label?: string | null;
  choice?: string | null;
  /** 1, 0, or NULL for a row from before v55 (unknown). */
  irreversible?: number | null;
  remember_rule: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface SkillRow {
  id: string;
  workspace_id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  version: string;
  author: string;
  license: string;
  category: string;
  tags_json: string;
  source: string;
  source_path: string | null;
  source_thread_id: string | null;
  current_version: number | null;
  created_at: string;
  updated_at: string;
}

export interface SkillVersionRow {
  id: string;
  skill_id: string;
  n: number;
  title: string;
  description: string;
  body: string;
  created_at: string;
  created_by: string | null;
  source: string;
  improvement_id: string | null;
}

export interface ConnectorRow {
  id: string;
  workspace_id: string;
  kind: string;
  label: string;
  transport: string;
  config_json: string;
  credential_ref: string | null;
  status: string;
  status_message: string | null;
  check_outcome: string | null;
  checked_at: string | null;
  added_by: string | null;
  created_at: string;
}

export interface RoutineRow {
  id: string;
  bot_id: string;
  name: string;
  instruction_md: string;
  tool_allowlist: string;
  source_thread_id: string | null;
  schedule_cron: string | null;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  timezone?: string | null;
  post_channel_id?: string | null;
  /** Migration 38. */
  catch_up?: string;
  steps_json?: string | null;
}

export interface WorkflowRunRow {
  id: string;
  routine_id: string;
  thread_id: string;
  status: string;
  dry_run: number;
  steps_json: string;
  state_json: string;
  started_at: string;
  ended_at: string | null;
}

export interface ArtifactRow {
  id: string;
  run_id: string;
  message_id: string | null;
  kind: string;
  title: string;
  uri: string;
  name: string;
  media_type: string;
  bytes: number;
  sha256: string;
  meta_json: string;
  created_at: string;
  /** Migration 33. */
  series_id?: string | null;
  version?: number | null;
  author?: string | null;
}

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

export function toWorkspace(r: WorkspaceRow): Workspace {
  return {
    id: str(r.id),
    name: str(r.name),
    knowledgeMd: str(r.knowledge_md),
    memoryBudgetChars:
      typeof r.memory_budget_chars === 'number' && r.memory_budget_chars > 0
        ? r.memory_budget_chars
        : DEFAULT_MEMORY_BUDGET_CHARS,
    logo: typeof r.logo === 'string' && r.logo ? r.logo : null,
    billTo: nullableStr(r.bill_to) || null,
    historyRetentionDays:
      typeof r.history_retention_days === 'number' && r.history_retention_days > 0 ? r.history_retention_days : null,
    // Stored as -1 for "until I clear them", so an older row reads as the default.
    astacRunsDays: typeof r.astac_runs_days === 'number' ? (r.astac_runs_days < 0 ? null : r.astac_runs_days) : ASTAC_RUNS_DEFAULT,
    routeWithModel: r.route_with_model === 1,
    labsDesktop: r.labs_desktop === 1,
    desktopApps: readApps(r.desktop_apps_json ?? null),
    labsPayments: r.labs_payments === 1,
    labsLearning: r.labs_learning !== 0,
    labsLearningImprovements: r.labs_learning_improvements !== 0,
    labsLearningAutonomy: r.labs_learning_autonomy !== 0,
    modelRouting: cleanConstraints(readJson(r.routing_json)),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

export function fromWorkspace(w: Workspace): WorkspaceRow {
  return {
    id: w.id,
    name: w.name,
    knowledge_md: w.knowledgeMd,
    memory_budget_chars: w.memoryBudgetChars,
    logo: w.logo,
    bill_to: w.billTo,
    created_at: w.createdAt,
    updated_at: w.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Bot                                                                 */
/* ------------------------------------------------------------------ */

/** A stored rule list, cleaned on the way out: a row that does not parse is no rules, never a guess. */
function parseRules(text: string | null | undefined): ApprovalRule[] {
  try {
    return sanitizeApprovalRules(text ? JSON.parse(text) : []);
  } catch {
    return [];
  }
}

function parseToolsOff(text: string | null | undefined): string[] {
  try {
    return sanitizeToolsOff(text ? JSON.parse(text) : []);
  } catch {
    return [];
  }
}

export function toBot(r: BotRow): Bot {
  /* A row written by sync or an older daemon may still carry an outside agent in its model policy: read it as today's runtime. */
  return normalizeBotRuntime(rawBot(r));
}

function rawBot(r: BotRow): Bot {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    name: str(r.name),
    role: str(r.role),
    systemPrompt: str(r.system_prompt),
    profileMd: str(r.profile_md),
    modelPolicy: parseModelPolicy(r.model_policy),
    connectorIds: parseStringArray(r.connector_ids),
    skillIds: parseStringArray(r.skill_ids),
    approvalPolicy: oneOf<ApprovalPolicy>(r.approval_policy, APPROVAL_POLICIES, 'ask_on_write'),
    budgetUsd: num(r.budget_usd),
    repoId: r.repo_id ? str(r.repo_id) : null,
    avatar: r.avatar ? str(r.avatar) : null,
    billTo: r.bill_to ? str(r.bill_to) : null,
    thinkingDefault: isEffort(r.thinking_default) ? r.thinking_default : null,
    learningEnabled: r.learning_enabled !== 0,
    autonomyEnabled: r.autonomy_enabled !== 0,
    approvalRules: parseRules(r.approval_rules),
    toolsOff: parseToolsOff(r.tools_off),
    access: cleanAccess(readJson(r.access_json)),
    paused: r.paused === 1,
    learningBudgetUsd: typeof r.learning_budget_usd === 'number' && r.learning_budget_usd >= 0 ? r.learning_budget_usd : DEFAULT_LEARNING_BUDGET_USD,
    routing: cleanBotRouting(readJson(r.routing_json)),
    runtime: cleanRuntime(r.runtime),
    archived: intToBool(r.archived),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

export function fromBot(b: Bot): BotRow {
  return {
    id: b.id,
    workspace_id: b.workspaceId,
    name: b.name,
    role: b.role,
    system_prompt: b.systemPrompt,
    profile_md: b.profileMd,
    model_policy: toJsonText(b.modelPolicy),
    connector_ids: toJsonText(b.connectorIds, '[]'),
    skill_ids: toJsonText(b.skillIds, '[]'),
    approval_policy: b.approvalPolicy,
    budget_usd: b.budgetUsd,
    repo_id: b.repoId,
    avatar: b.avatar,
    bill_to: b.billTo,
    thinking_default: b.thinkingDefault ?? null,
    learning_enabled: b.learningEnabled === false ? 0 : 1,
    autonomy_enabled: b.autonomyEnabled === false ? 0 : 1,
    approval_rules: toJsonText(b.approvalRules ?? [], '[]'),
    tools_off: toJsonText(b.toolsOff ?? [], '[]'),
    access_json: toJsonText(cleanAccess(b.access)),
    paused: b.paused ? 1 : 0,
    learning_budget_usd: typeof b.learningBudgetUsd === 'number' && b.learningBudgetUsd >= 0 ? b.learningBudgetUsd : DEFAULT_LEARNING_BUDGET_USD,
    routing_json: routingJson(cleanBotRouting(b.routing ?? null)),
    runtime: cleanRuntime(b.runtime),
    archived: boolToInt(b.archived),
    created_at: b.createdAt,
    updated_at: b.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Channel                                                             */
/* ------------------------------------------------------------------ */

export function toChannel(r: ChannelRow): Channel {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    kind: oneOf<ChannelKind>(r.kind, CHANNEL_KINDS, 'channel'),
    name: str(r.name),
    memberBotIds: parseStringArray(r.member_bot_ids),
    archived: intToBool(r.archived),
    createdAt: str(r.created_at),
    purpose: typeof r.purpose === 'string' ? r.purpose : '',
    brief: readBrief(r.brief_json ?? null),
    leadBotId: nullableStr(r.lead_bot_id ?? null),
    proactive: intToBool(r.proactive ?? 0),
    digestRoutineId: nullableStr(r.digest_routine_id ?? null),
    plays: readPlays(r.plays_json ?? null),
  };
}

export function fromChannel(c: Channel): ChannelRow {
  return {
    id: c.id,
    workspace_id: c.workspaceId,
    kind: c.kind,
    name: c.name,
    member_bot_ids: toJsonText(c.memberBotIds, '[]'),
    archived: boolToInt(c.archived),
    created_at: c.createdAt,
    purpose: c.purpose,
    brief_json: c.brief ? JSON.stringify(c.brief) : null,
    lead_bot_id: c.leadBotId,
    proactive: boolToInt(c.proactive),
    digest_routine_id: c.digestRoutineId,
    plays_json: c.plays.length > 0 ? JSON.stringify(c.plays) : null,
  };
}

/** A team's jobs as stored. One that can't be read is left out rather than taking the team with it. */
function readPlays(json: string | null): TeamPlay[] {
  if (!json) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((v: unknown): TeamPlay[] => {
    if (typeof v !== 'object' || v === null) return [];
    const x = v as Record<string, unknown>;
    const steps = (Array.isArray(x['steps']) ? x['steps'] : []).flatMap((s: unknown): TeamPlay['steps'] => {
      if (typeof s !== 'object' || s === null) return [];
      const y = s as Record<string, unknown>;
      return typeof y['botId'] === 'string' && typeof y['part'] === 'string' ? [{ botId: y['botId'], part: y['part'], ask: y['ask'] === true, check: y['check'] === true }] : [];
    });
    const words = (k: string): string => (typeof x[k] === 'string' ? (x[k] as string) : '');
    if (!words('id') || !words('name') || steps.length === 0) return [];
    return [{ id: words('id'), name: words('name'), line: words('line'), about: words('about'), steps, capUsd: typeof x['capUsd'] === 'number' && x['capUsd'] > 0 ? x['capUsd'] : null }];
  });
}

/** One list of a brief as stored: items with an id and words; anything else dropped. */
function readBriefItems(v: unknown): BriefItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((i): i is BriefItem => Boolean(i) && typeof i.id === 'string' && typeof i.text === 'string' && i.text.trim().length > 0)
    .map((i) => ({
      id: i.id,
      text: i.text,
      by: typeof i.by === 'string' && i.by ? i.by : 'person',
      at: typeof i.at === 'string' ? i.at : '',
      messageId: typeof i.messageId === 'string' ? i.messageId : null,
    }));
}

/** A stored brief, or null when there is none or it does not read. */
function readBrief(json: string | null): ChannelBrief | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<ChannelBrief> | null;
    if (!v || typeof v !== 'object') return null;
    return {
      facts: readBriefItems(v.facts),
      decisions: readBriefItems(v.decisions),
      questions: readBriefItems(v.questions),
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Thread                                                              */
/* ------------------------------------------------------------------ */

export function toThread(r: ThreadRow): Thread {
  return {
    id: str(r.id),
    channelId: str(r.channel_id),
    title: str(r.title),
    runtimeSessionId: nullableStr(r.runtime_session_id),
    botId: str(r.bot_id),
    status: oneOf<ThreadStatus>(r.status, THREAD_STATUSES, 'open'),
    createdAt: str(r.created_at),
    lastActiveAt: str(r.last_active_at),
    skillHintDismissedAt: nullableStr(r.skill_hint_dismissed_at),
    clearedAt: nullableStr(r.cleared_at ?? null),
  };
}

export function fromThread(t: Thread): ThreadRow {
  return {
    id: t.id,
    channel_id: t.channelId,
    title: t.title,
    runtime_session_id: t.runtimeSessionId,
    bot_id: t.botId,
    status: t.status,
    created_at: t.createdAt,
    last_active_at: t.lastActiveAt,
    skill_hint_dismissed_at: t.skillHintDismissedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Message                                                             */
/* ------------------------------------------------------------------ */

export function toMessage(r: MessageRow): Message {
  return {
    id: str(r.id),
    threadId: str(r.thread_id),
    authorKind: oneOf<AuthorKind>(r.author_kind, AUTHOR_KINDS, 'system'),
    authorId: str(r.author_id),
    bodyMd: str(r.body_md),
    handoffFromBotId: nullableStr(r.handoff_from_bot_id),
    askedBotId: nullableStr(r.asked_bot_id),
    /*
     * Both halves or neither. A reason with no bot names nobody and a bot with
     * no reason says nothing, and either on its own would make the client
     * render a refusal row it cannot fill in — so a half-written pair reads as
     * an ordinary system message, which is what it was before this column.
     */
    refusal:
      r.refusal_reason == null || r.refusal_bot_id == null
        ? null
        : {
            reason: oneOf<DispatchRefusal>(r.refusal_reason, DISPATCH_REFUSALS, 'unavailable'),
            botId: str(r.refusal_bot_id),
          },
    parentId: r.parent_id == null ? null : str(r.parent_id),
    triggerDepth: Number(r.trigger_depth ?? 0),
    createdAt: str(r.created_at),
    decidedAt: nullableStr(r.decided_at ?? null),
    jobId: nullableStr(r.job_id ?? null),
    route: readRoute(r.route_json ?? null),
    relay: readRelay(r.relay_json ?? null),
    ask: readAsk(r.ask_json ?? null),
    partOf: nullableStr(r.part_of ?? null),
  };
}

/** A question with choices as stored, or null. Malformed reads as no choices. */
function readAsk(json: string | null): MessageAsk | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as MessageAsk;
    if (!v || typeof v.question !== 'string' || !Array.isArray(v.choices)) return null;
    const choices = v.choices.filter((c): c is string => typeof c === 'string' && c.trim().length > 0);
    if (choices.length < 2) return null;
    return v.offer === true ? { question: v.question, choices, offer: true } : { question: v.question, choices };
  } catch {
    return null;
  }
}

const RELAY_STATES: readonly RelayState[] = ['running', 'held', 'done', 'stopped'];
const RELAY_HOLDS: readonly RelayHold[] = ['yes', 'paused', 'back', 'unsure', 'cap'];
const RELAY_STEP_STATUSES: readonly RelayStepStatus[] = ['waiting', 'working', 'done', 'failed', 'asked', 'skipped'];

/**
 * A relay as stored, or null. Anything malformed reads as no relay rather than
 * a half one: a strip with steps missing would say agents were never asked.
 */
function readRelay(json: string | null): Relay | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Relay;
    if (!v || !Array.isArray(v.steps) || v.steps.length === 0) return null;
    if (!RELAY_STATES.includes(v.state)) return null;
    const steps = v.steps.filter(
      (st) => st && typeof st.botId === 'string' && RELAY_STEP_STATUSES.includes(st.status),
    );
    if (steps.length !== v.steps.length) return null;
    return {
      steps: steps.map((st) => ({
        botId: st.botId,
        part: typeof st.part === 'string' ? st.part : '',
        status: st.status,
        runId: typeof st.runId === 'string' ? st.runId : null,
        messageId: typeof st.messageId === 'string' ? st.messageId : null,
        error: typeof st.error === 'string' ? st.error : null,
        ...(st.ask === true ? { ask: true } : {}),
        ...(typeof st.yesAt === 'string' ? { yesAt: st.yesAt } : {}),
        ...(st.check === true ? { check: true } : {}),
        ...(st.verdict === 'passed' || st.verdict === 'back' ? { verdict: st.verdict } : {}),
        ...(typeof st.sentBack === 'number' && st.sentBack > 0 ? { sentBack: st.sentBack } : {}),
        ...(typeof st.fix === 'string' && st.fix ? { fix: st.fix } : {}),
      })),
      state: v.state,
      plannedBy: v.plannedBy === 'model' ? 'model' : 'order',
      why: typeof v.why === 'string' ? v.why : null,
      startedBy: typeof v.startedBy === 'string' ? v.startedBy : null,
      effort: v.effort ?? null,
      ask: typeof v.ask === 'string' ? v.ask : null,
      ...(v.hold && RELAY_HOLDS.includes(v.hold) ? { hold: v.hold } : {}),
      ...(v.play && typeof v.play.id === 'string' && typeof v.play.name === 'string' ? { play: { id: v.play.id, name: v.play.name } } : {}),
      ...(typeof v.capUsd === 'number' && v.capUsd > 0 ? { capUsd: v.capUsd } : {}),
      ...(typeof v.spentUsd === 'number' ? { spentUsd: v.spentUsd } : {}),
      ...(typeof v.endedAt === 'string' ? { endedAt: v.endedAt } : {}),
    };
  } catch {
    return null;
  }
}

/** The Labs app allowlist: names, trimmed, no blanks, at most fifty. */
function readApps(json: string | null): string[] {
  try {
    const v = JSON.parse(json ?? '[]') as unknown;
    return Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 50) : [];
  } catch {
    return [];
  }
}

/** A stored route, or null when there is none or it does not read. */
function readRoute(json: string | null): RouteDecision | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as RouteDecision;
    return v && (v.intent === 'chat' || v.intent === 'delegate' || v.intent === 'create') ? v : null;
  } catch {
    return null;
  }
}

export function fromMessage(m: Message): MessageRow {
  return {
    id: m.id,
    thread_id: m.threadId,
    author_kind: m.authorKind,
    author_id: m.authorId,
    body_md: m.bodyMd,
    handoff_from_bot_id: m.handoffFromBotId,
    asked_bot_id: m.askedBotId,
    refusal_reason: m.refusal?.reason ?? null,
    refusal_bot_id: m.refusal?.botId ?? null,
    parent_id: m.parentId,
    trigger_depth: m.triggerDepth,
    created_at: m.createdAt,
    job_id: m.jobId ?? null,
    part_of: m.partOf ?? null,
  };
}

const ATTACHMENT_KINDS = ['image', 'text'] as const;

export function toAttachment(r: AttachmentRow): Attachment {
  return {
    id: str(r.id),
    messageId: str(r.message_id),
    kind: oneOf<AttachmentKind>(r.kind, ATTACHMENT_KINDS, 'text'),
    name: str(r.name),
    mediaType: str(r.media_type),
    bytes: Number(r.bytes ?? 0),
    sha256: str(r.sha256),
    createdAt: str(r.created_at),
  };
}

export function fromAttachment(a: Attachment): AttachmentRow {
  return {
    id: a.id,
    message_id: a.messageId,
    kind: a.kind,
    name: a.name,
    media_type: a.mediaType,
    bytes: a.bytes,
    sha256: a.sha256,
    created_at: a.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

export function toRun(r: RunRow): Run {
  return {
    id: str(r.id),
    messageId: str(r.message_id),
    threadId: str(r.thread_id),
    botId: str(r.bot_id),
    status: oneOf<RunStatus>(r.status, RUN_STATUSES, 'queued'),
    prompt: str(r.prompt),
    error: nullableStr(r.error),
    tokensIn: num(r.tokens_in),
    tokensOut: num(r.tokens_out),
    tokensCached: num(r.tokens_cached),
    tokensCacheWrite: num(r.tokens_cache_write ?? 0),
    costUsd: num(r.cost_usd),
    startedAt: str(r.started_at),
    endedAt: nullableStr(r.ended_at),
    routineId: nullableStr(r.routine_id),
    initiator: toInitiator(r.initiator),
    startedBy: nullableStr(r.started_by),
    client: nullableStr(r.client),
    effort: isEffort(r.effort) ? r.effort : null,
    workflowRunId: nullableStr(r.workflow_run_id ?? null),
    dryRun: intToBool(r.dry_run ?? 0),
    outcome: (RUN_OUTCOMES as readonly string[]).includes(r.outcome ?? '') ? (r.outcome as RunOutcome) : null,
    route: cleanRouteInfo(readJson(r.route_json)),
  };
}

/** A JSON column, read without letting a bad value take the row down. */
export function readJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Null for nothing to store, so "no routing" stays a NULL and not the text "null". */
export function routingJson(v: unknown): string | null {
  return v === null || v === undefined ? null : JSON.stringify(v);
}

export function fromRun(r: Run): RunRow {
  return {
    id: r.id,
    message_id: r.messageId,
    thread_id: r.threadId,
    bot_id: r.botId,
    status: r.status,
    prompt: r.prompt,
    error: r.error,
    tokens_in: r.tokensIn,
    tokens_out: r.tokensOut,
    tokens_cached: r.tokensCached,
    cost_usd: r.costUsd,
    started_at: r.startedAt,
    ended_at: r.endedAt,
    routine_id: r.routineId,
    initiator: r.initiator,
    started_by: r.startedBy ?? null,
    client: r.client ?? null,
    effort: r.effort ?? null,
    workflow_run_id: r.workflowRunId ?? null,
    dry_run: boolToInt(r.dryRun ?? false),
  };
}

/* ------------------------------------------------------------------ */
/* Step                                                                */
/* ------------------------------------------------------------------ */

export function toStep(r: StepRow): Step {
  return {
    id: str(r.id),
    runId: str(r.run_id),
    ordinal: num(r.ordinal),
    kind: oneOf<StepKind>(r.kind, STEP_KINDS, 'think'),
    summary: str(r.summary),
    model: nullableStr(r.model),
    tokensIn: num(r.tokens_in),
    tokensOut: num(r.tokens_out),
    tokensCached: num(r.tokens_cached),
    tokensCacheWrite: num(r.tokens_cache_write ?? 0),
    costUsd: num(r.cost_usd),
    savingsUsd: nullableNum(r.savings_usd),
    baselineModel: nullableStr(r.baseline_model),
    baselineReason: baselineReason(r.baseline_reason),
    baselineCostUsd: nullableNum(r.baseline_cost_usd),
    costBasis: toCostBasis(r.cost_basis),
    latencyMs: num(r.latency_ms),
    createdAt: str(r.created_at),
    reasoning: nullableStr(r.reasoning ?? null),
    screenshotSha: nullableStr(r.screenshot_sha ?? null),
  };
}

export function fromStep(s: Step): StepRow {
  return {
    id: s.id,
    run_id: s.runId,
    ordinal: s.ordinal,
    kind: s.kind,
    summary: s.summary,
    model: s.model,
    tokens_in: s.tokensIn,
    tokens_out: s.tokensOut,
    tokens_cached: s.tokensCached,
    cost_usd: s.costUsd,
    savings_usd: s.savingsUsd,
    baseline_model: s.baselineModel,
    baseline_reason: s.baselineReason,
    baseline_cost_usd: s.baselineCostUsd,
    cost_basis: s.costBasis ?? null,
    latency_ms: s.latencyMs,
    created_at: s.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Tool call                                                           */
/* ------------------------------------------------------------------ */

function parseInjection(raw: string | null | undefined): ToolCall['injection'] {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const matches = parsed
      .filter((m): m is { rule: unknown; excerpt: unknown } => Boolean(m) && typeof m === 'object')
      .map((m) => ({ rule: String(m.rule ?? ''), excerpt: String(m.excerpt ?? '') }));
    return matches.length ? matches : null;
  } catch {
    return null;
  }
}

export function toToolCall(r: ToolCallRow): ToolCall {
  return {
    id: str(r.id),
    stepId: str(r.step_id),
    runId: str(r.run_id),
    server: str(r.server),
    tool: str(r.tool),
    argsJson: str(r.args_json, '{}'),
    resultJson: nullableStr(r.result_json),
    isReadOnly: intToBool(r.is_read_only),
    ok: nullableBool(r.ok),
    injection: parseInjection(r.injection_json),
    createdAt: str(r.created_at),
    simulated: intToBool(r.simulated ?? 0),
    trust: r.trust === 'external' ? 'external' : 'internal',
    ...(r.arg_check === 'repaired' || r.arg_check === 'invalid' || r.arg_check === 'retried' ? { argCheck: r.arg_check } : {}),
  };
}

export function fromToolCall(t: ToolCall): ToolCallRow {
  return {
    id: t.id,
    step_id: t.stepId,
    run_id: t.runId,
    server: t.server,
    tool: t.tool,
    args_json: t.argsJson,
    result_json: t.resultJson,
    is_read_only: boolToInt(t.isReadOnly),
    ok: nullableBoolToInt(t.ok),
    injection_json: t.injection ? JSON.stringify(t.injection) : null,
    created_at: t.createdAt,
    simulated: boolToInt(t.simulated ?? false),
    trust: t.trust ?? 'internal',
    arg_check: t.argCheck ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Approval                                                            */
/* ------------------------------------------------------------------ */

export function toApproval(r: ApprovalRow): Approval {
  return {
    id: str(r.id),
    runId: str(r.run_id),
    threadId: str(r.thread_id),
    botId: str(r.bot_id),
    requestId: str(r.request_id),
    kind: oneOf<ApprovalKind>(r.kind, APPROVAL_KINDS, 'other'),
    intention: str(r.intention),
    target: str(r.target),
    detail: str(r.detail),
    detailJson: nullableStr(r.detail_json),
    initiator: toInitiator(r.initiator),
    decidedBy: toDecidedBy(r.decided_by),
    startedBy: nullableStr(r.started_by),
    decidedByName: nullableStr(r.decided_by_name),
    decidedVia: r.decided_via === 'phone' || r.decided_via === 'telegram' ? r.decided_via : null,
    decidedViaLabel: nullableStr(r.decided_via_label ?? null),
    choice: r.choice === 'turn_on' ? 'turn_on' : null,
    state: oneOf<ApprovalState>(r.state, APPROVAL_STATES, 'pending'),
    rememberRule: nullableStr(r.remember_rule),
    irreversible: r.irreversible === 1 ? true : r.irreversible === 0 ? false : null,
    decidedAt: nullableStr(r.decided_at),
    createdAt: str(r.created_at),
  };
}

export function fromApproval(a: Approval): ApprovalRow {
  return {
    id: a.id,
    run_id: a.runId,
    thread_id: a.threadId,
    bot_id: a.botId,
    request_id: a.requestId,
    kind: a.kind,
    intention: a.intention,
    target: a.target,
    detail: a.detail,
    detail_json: a.detailJson,
    state: a.state,
    initiator: a.initiator,
    decided_by: a.decidedBy,
    started_by: a.startedBy ?? null,
    decided_by_name: a.decidedByName ?? null,
    decided_via: a.decidedVia ?? null,
    decided_via_label: a.decidedViaLabel ?? null,
    choice: a.choice ?? null,
    irreversible: a.irreversible === true ? 1 : a.irreversible === false ? 0 : null,
    remember_rule: a.rememberRule,
    decided_at: a.decidedAt,
    created_at: a.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Connector                                                           */
/* ------------------------------------------------------------------ */

const SKILL_SOURCES: readonly SkillSource[] = ['paste', 'folder', 'thread', 'starter'];

export interface RepoRow {
  id: string;
  workspace_id: string;
  name: string;
  kind: string;
  remote_url: string;
  default_branch: string;
  credential_key: string | null;
  state: string;
  error: string | null;
  last_fetched_at: string | null;
  /** JSON array of `host:port`, or NULL for no jail. See `Repo.networkAllow`. */
  network_allow: string | null;
  created_at: string;
  updated_at: string;
}

export function toRepo(r: RepoRow): Repo {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    name: str(r.name),
    kind: oneOf<RepoKind>(r.kind, REPO_KINDS, 'clone'),
    remoteUrl: str(r.remote_url),
    defaultBranch: str(r.default_branch) || 'main',
    credentialKey: r.credential_key ? str(r.credential_key) : null,
    state: oneOf<RepoState>(r.state, REPO_STATES, 'pending'),
    error: r.error ? str(r.error) : null,
    lastFetchedAt: r.last_fetched_at ? str(r.last_fetched_at) : null,
    /*
     * NULL stays null -- it is "no jail" and is not the same as an empty
     * allowlist. Unparseable JSON also becomes null rather than `[]`: a jail
     * built from a corrupt row would block every host and look like a network
     * outage, where no jail is what the shell did before this column existed.
     * The honest failure here is the old behaviour, not the strictest one.
     */
    networkAllow: parseAllow(r.network_allow),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function parseAllow(raw: string | null): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return null;
  }
}

export function fromRepo(r: Repo): RepoRow {
  return {
    id: r.id,
    workspace_id: r.workspaceId,
    name: r.name,
    kind: r.kind,
    remote_url: r.remoteUrl,
    default_branch: r.defaultBranch,
    credential_key: r.credentialKey,
    state: r.state,
    error: r.error,
    last_fetched_at: r.lastFetchedAt,
    network_allow: r.networkAllow === null ? null : JSON.stringify(r.networkAllow),
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  };
}

const REPO_STATES = ['pending', 'cloning', 'ready', 'error'] as const;
const REPO_KINDS = ['clone', 'local'] as const;
type RepoKind = (typeof REPO_KINDS)[number];

export function toSkill(r: SkillRow): Skill {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    slug: str(r.slug),
    title: str(r.title),
    description: str(r.description),
    body: str(r.body),
    version: str(r.version),
    author: str(r.author),
    license: str(r.license),
    category: str(r.category),
    tags: parseStringArray(r.tags_json),
    source: oneOf<SkillSource>(r.source, SKILL_SOURCES, 'paste'),
    sourcePath: nullableStr(r.source_path),
    sourceThreadId: nullableStr(r.source_thread_id),
    currentVersion: typeof r.current_version === 'number' ? r.current_version : null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

const SKILL_VERSION_SOURCES: readonly SkillVersionSource[] = ['user', 'distill', 'import', 'improvement', 'restore'];

export function toSkillVersion(r: SkillVersionRow): SkillVersion {
  return {
    id: str(r.id),
    skillId: str(r.skill_id),
    n: Number(r.n),
    title: str(r.title),
    description: str(r.description),
    body: str(r.body),
    createdAt: str(r.created_at),
    createdBy: nullableStr(r.created_by),
    source: oneOf<SkillVersionSource>(r.source, SKILL_VERSION_SOURCES, 'import'),
    improvementId: nullableStr(r.improvement_id),
  };
}

export function fromSkill(s: Skill): SkillRow {
  return {
    id: s.id,
    workspace_id: s.workspaceId,
    slug: s.slug,
    title: s.title,
    description: s.description,
    body: s.body,
    version: s.version,
    author: s.author,
    license: s.license,
    category: s.category,
    tags_json: toJsonText(s.tags, '[]'),
    source: s.source,
    source_path: s.sourcePath,
    source_thread_id: s.sourceThreadId,
    current_version: s.currentVersion,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

export function toConnector(r: ConnectorRow): Connector {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    kind: str(r.kind),
    label: str(r.label),
    transport: oneOf<ConnectorTransport>(r.transport, CONNECTOR_TRANSPORTS, 'stdio'),
    configJson: str(r.config_json, '{}'),
    credentialRef: nullableStr(r.credential_ref),
    status: oneOf<ConnectorStatus>(r.status, CONNECTOR_STATUSES, 'unconfigured'),
    statusMessage: nullableStr(r.status_message),
    checkOutcome:
      r.check_outcome === null || r.check_outcome === undefined
        ? null
        : oneOf<ConnectorCheckOutcome>(r.check_outcome, CONNECTOR_CHECK_OUTCOMES, 'unreachable'),
    checkedAt: nullableStr(r.checked_at),
    addedBy: nullableStr(r.added_by),
    createdAt: str(r.created_at),
  };
}

export function fromConnector(c: Connector): ConnectorRow {
  return {
    id: c.id,
    workspace_id: c.workspaceId,
    kind: c.kind,
    label: c.label,
    transport: c.transport,
    config_json: c.configJson,
    credential_ref: c.credentialRef,
    status: c.status,
    status_message: c.statusMessage,
    check_outcome: c.checkOutcome,
    checked_at: c.checkedAt,
    added_by: c.addedBy ?? null,
    created_at: c.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Routine                                                             */
/* ------------------------------------------------------------------ */

export function toRoutine(r: RoutineRow): Routine {
  return {
    id: str(r.id),
    botId: str(r.bot_id),
    name: str(r.name),
    instructionMd: str(r.instruction_md),
    toolAllowlist: parseStringArray(r.tool_allowlist),
    sourceThreadId: nullableStr(r.source_thread_id),
    scheduleCron: nullableStr(r.schedule_cron),
    enabled: intToBool(r.enabled),
    lastRunAt: nullableStr(r.last_run_at),
    nextRunAt: nullableStr(r.next_run_at),
    createdAt: str(r.created_at),
    timezone: nullableStr(r.timezone ?? null),
    postChannelId: nullableStr(r.post_channel_id ?? null),
    catchUp: oneOf(r.catch_up, CATCH_UP_POLICIES, 'ask'),
    steps: parseSteps(r.steps_json),
  };
}

export function fromRoutine(r: Routine): RoutineRow {
  return {
    id: r.id,
    bot_id: r.botId,
    name: r.name,
    instruction_md: r.instructionMd,
    tool_allowlist: toJsonText(r.toolAllowlist, '[]'),
    source_thread_id: r.sourceThreadId,
    schedule_cron: r.scheduleCron,
    enabled: boolToInt(r.enabled),
    last_run_at: r.lastRunAt,
    next_run_at: r.nextRunAt,
    created_at: r.createdAt,
    timezone: r.timezone ?? null,
    post_channel_id: r.postChannelId ?? null,
    catch_up: r.catchUp ?? 'ask',
    // Empty and absent are the same thing -- a one-step routine -- and are
    // stored the same way, so "is this a workflow" is one question in SQL too.
    steps_json: r.steps && r.steps.length > 0 ? toJsonText(r.steps, '[]') : null,
  };
}

/**
 * A workflow's steps, read back. Shape only: whether a step's bot still exists
 * is the runner's question at run time (a step whose bot was deleted fails
 * with a sentence), not a reason to drop the step from the editor.
 */
export function parseSteps(v: unknown): WorkflowStep[] | null {
  const parsed = parseJson(v);
  if (!Array.isArray(parsed)) return null;
  const steps = parsed
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x))
    .filter((x) => typeof x.id === 'string' && typeof x.instructionMd === 'string')
    .map(
      (x): WorkflowStep => ({
        id: x.id as string,
        title: str(x.title),
        instructionMd: x.instructionMd as string,
        botId: nullableStr(x.botId),
        toolAllowlist: Array.isArray(x.toolAllowlist)
          ? x.toolAllowlist.filter((t): t is string => typeof t === 'string')
          : null,
        // An approval the column cannot vouch for reads as the tightest, never as none.
        approval: x.approval === null || x.approval === undefined ? null : oneOf(x.approval, APPROVAL_POLICIES, 'ask_always'),
        onlyIf: nullableStr(x.onlyIf),
        forEach: nullableStr(x.forEach),
      }),
    );
  return steps.length > 0 ? steps : null;
}

/* ------------------------------------------------------------------ */
/* Workflow run                                                        */
/* ------------------------------------------------------------------ */

const WORKFLOW_RUN_STATUSES = ['running', 'done', 'failed', 'cancelled'] as const;
const WORKFLOW_STEP_STATUSES = ['waiting', 'running', 'done', 'skipped', 'failed', 'cancelled'] as const;

function parseStepStates(v: unknown): WorkflowStepState[] {
  const parsed = parseJson(v);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && typeof (x as { stepId?: unknown }).stepId === 'string')
    .map((x) => ({
      stepId: x.stepId as string,
      status: oneOf(x.status, WORKFLOW_STEP_STATUSES, 'waiting'),
      runId: nullableStr(x.runId),
      summary: nullableStr(x.summary),
      costUsd: num(x.costUsd),
      startedAt: nullableStr(x.startedAt),
      endedAt: nullableStr(x.endedAt),
      pendingApprovals: num(x.pendingApprovals),
    }));
}

export function toWorkflowRun(r: WorkflowRunRow): WorkflowRun {
  return {
    id: str(r.id),
    routineId: str(r.routine_id),
    threadId: str(r.thread_id),
    status: oneOf(r.status, WORKFLOW_RUN_STATUSES, 'failed'),
    dryRun: intToBool(r.dry_run),
    steps: parseSteps(r.steps_json) ?? [],
    state: parseStepStates(r.state_json),
    startedAt: str(r.started_at),
    endedAt: nullableStr(r.ended_at),
  };
}

export function fromWorkflowRun(r: WorkflowRun): WorkflowRunRow {
  return {
    id: r.id,
    routine_id: r.routineId,
    thread_id: r.threadId,
    status: r.status,
    dry_run: boolToInt(r.dryRun),
    steps_json: toJsonText(r.steps, '[]'),
    state_json: toJsonText(r.state, '[]'),
    started_at: r.startedAt,
    ended_at: r.endedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Artifact                                                            */
/* ------------------------------------------------------------------ */

export function toArtifact(r: ArtifactRow): Artifact {
  return {
    id: str(r.id),
    runId: str(r.run_id),
    messageId: r.message_id ? str(r.message_id) : null,
    kind: oneOf<ArtifactKind>(r.kind, ARTIFACT_KINDS, 'file'),
    title: str(r.title),
    uri: str(r.uri),
    name: str(r.name),
    mediaType: str(r.media_type),
    bytes: Number(r.bytes) || 0,
    sha256: str(r.sha256),
    metaJson: str(r.meta_json, '{}'),
    createdAt: str(r.created_at),
    seriesId: r.series_id ? str(r.series_id) : null,
    version: Number(r.version) > 0 ? Number(r.version) : 1,
    author: r.author === 'person' ? 'person' : 'bot',
  };
}

export function fromArtifact(a: Artifact): ArtifactRow {
  return {
    id: a.id,
    run_id: a.runId,
    message_id: a.messageId,
    kind: a.kind,
    title: a.title,
    uri: a.uri,
    name: a.name,
    media_type: a.mediaType,
    bytes: a.bytes,
    sha256: a.sha256,
    meta_json: a.metaJson,
    created_at: a.createdAt,
    series_id: a.seriesId ?? a.id,
    version: a.version ?? 1,
    author: a.author ?? 'bot',
  };
}

/** The four ways a run can begin. Anything else on the row reads as `person`. */
/*
 * Re-exported, not re-declared.
 *
 * This was its own literal array, and that is exactly how `'event'` came to be
 * written to the database and read back as `'person'`: adding a value to the
 * `Initiator` union did not add it here, and `toInitiator` falls back rather than
 * throwing, so nothing failed. The list lives beside the type in
 * `@harness/core` now, with a compile-time assertion that the two agree.
 */
import { ASTAC_RUNS_DEFAULT, cleanAccess, INITIATORS, isEffort, cleanRuntime, normalizeBotRuntime, RUN_OUTCOMES, cleanBotRouting, cleanConstraints, cleanRouteInfo, type RunOutcome, type TeamPlay } from '@harness/core';
export { INITIATORS };

/** Narrow a stored initiator, defaulting to the interactive case. */
export function toInitiator(v: unknown): Initiator {
  return oneOf<Initiator>(v, INITIATORS, 'person');
}

/** Narrow a stored decider. Null means nobody has decided yet. */
export function toDecidedBy(v: unknown): 'person' | 'policy' | null {
  return v === 'person' || v === 'policy' ? v : null;
}
