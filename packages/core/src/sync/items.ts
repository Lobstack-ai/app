/**
 * Account sync (phase 1): what each item's plaintext looks like, and the one
 * place that turns workspace rows into item bodies and back.
 *
 * Spec: 2026-12-03 phase 1 §3.1 (what syncs), §5.2 (apply), §5.3 (conflicts).
 *
 * The rules this file keeps:
 *
 * - Every body is a strict zod object. A field this file does not name is
 *   refused, on the way out and on the way in, so a body never carries more
 *   than the schema says.
 * - Encoders read columns by name from an allow-list (`SYNC_SOURCE_COLUMNS`).
 *   A column that is not on it never reaches a body. The store's leak test
 *   (packages/store/src/syncLeak.test.ts) fills every other column of every
 *   table with a marker and proves no marker comes out.
 * - A forbidden-key guard runs over every body, recursively, before and
 *   after validation. It is the same list the shared-sync server refuses
 *   (shared-sync-protocol.md §3), plus the store's own secret-bearing column
 *   names. Defence in depth: the allow-list should already make it unreachable.
 * - LWW kinds carry `fv: {field: [ms, deviceId]}` for the per-field merge.
 * - Every workspace-scoped body carries `workspaceId`. The two placeholders
 *   (`decision`, `keyring`) are account-wide and owned by the crypto module.
 *
 * No network, no crypto, no store access here: rows in, bodies out.
 */

import { z } from 'zod';
import { MAX_WORKFLOW_STEPS, type WorkflowStep } from '../canvas.js';
import type { ModelPolicy, TriggerCondition } from '../domain.js';
import { legacyModelPolicy, normalizeBotRuntime } from '../agentRuntime.js';
import { MAX_STEP_CONDITION, MAX_STEP_INSTRUCTION, MAX_STEP_TITLE, MAX_STEP_TOOLS, MAX_TOOL_NAME_CHARS } from '../workflows.js';
import { base64urlDecode, type RelayCard } from '../relay/protocol.js';

/* ------------------------------------------------------------------ */
/* Kinds                                                               */
/* ------------------------------------------------------------------ */

/**
 * The item kinds (spec §3.1), in the spec's order.
 *
 * TODO(#309): once `packages/core/src/sync/crypto.ts` is on main, import its
 * `SYNC_ITEM_KINDS` here and delete this copy. crypto.ts may import nothing but
 * the relay protocol (it is copied verbatim to the site), so the list has to
 * live there and this file has to follow it, not the other way round. Until
 * then `items.test.ts` compares the two whenever crypto.ts exists.
 */
export const SYNC_BODY_KINDS = [
  'workspace', 'agent', 'channel', 'thread', 'lease', 'message', 'run', 'approval',
  'decision', 'artifact', 'memory', 'routine', 'trigger', 'inbox_message', 'keyring',
] as const;
export type SyncBodyKind = (typeof SYNC_BODY_KINDS)[number];

/** Kinds that are made from workspace rows, so have an encoder and a decoder. */
export const SYNC_ROW_KINDS = [
  'workspace', 'agent', 'channel', 'thread', 'message', 'run', 'approval', 'artifact', 'memory', 'routine', 'trigger',
] as const;
export type SyncRowKind = (typeof SYNC_ROW_KINDS)[number];

/** Fields merged last-writer-wins, per kind (spec §5.3). Each body's `fv` may name only these. */
export const SYNC_LWW_FIELDS = {
  workspace: ['name', 'knowledgeMd'],
  agent: [
    'name', 'avatar', 'role', 'systemPrompt', 'modelPolicy', 'approvalPolicy', 'budgetUsd', 'archived',
    'thinkingDefault', 'toolsOff', 'connectorKinds', 'skillSlugs', 'placement', 'runnerDeviceId',
  ],
  channel: ['name', 'memberBotIds', 'archived', 'purpose', 'leadBotId', 'proactive'],
  thread: ['title', 'status', 'clearedAt', 'lastActiveAt'],
  memory: ['text', 'kind', 'pinned', 'forgottenAt'],
  routine: [
    'name', 'instructionMd', 'toolAllowlist', 'scheduleCron', 'timezone', 'enabled', 'postChannelId', 'catchUp', 'steps',
  ],
  trigger: [
    'name', 'instructionMd', 'toolAllowlist', 'repoFilter', 'actorLogin', 'enabled', 'filter', 'postChannelId',
    'maxPerMinute', 'maxPerDay',
  ],
} as const;
export type SyncLwwKind = keyof typeof SYNC_LWW_FIELDS;

/** `{field: [ms, deviceId]}`: when a field last changed and on which device (spec §5.3). */
export type SyncFieldVersions = Record<string, [number, string]>;

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type SyncBodyProblem =
  /** A key that never leaves a computer appeared somewhere in a body. */
  | 'forbidden_key'
  /** The body does not match its kind's schema. */
  | 'invalid_body'
  /** The rows handed to an encoder do not make a body (bad JSON in a column, ids that do not line up). */
  | 'invalid_row'
  /** Something this client must not write in phase 1 (a cloud-placed agent, a thread memory). */
  | 'refused';

export class SyncBodyError extends Error {
  constructor(
    readonly code: SyncBodyProblem,
    message: string,
  ) {
    super(message);
    this.name = 'SyncBodyError';
  }
}

/* ------------------------------------------------------------------ */
/* Forbidden keys                                                      */
/* ------------------------------------------------------------------ */

/**
 * Keys that never appear in a body, at any depth. Matched after folding case
 * and dropping everything but letters and digits, so `secret_ref`,
 * `secretRef` and `SECRET-REF` are one key.
 *
 * The first eleven are shared-sync-protocol.md §3 verbatim. The rest are the
 * store's secret- or engine-bearing column names (spec §3.1) and their usual
 * spellings elsewhere.
 */
export const SYNC_FORBIDDEN_KEYS = [
  'connectorIds', 'skillIds', 'repoId', 'profileMd', 'credentialRef', 'secretRef',
  'authorization', 'token', 'apiKey', 'password', 'secret',
  'argsJson', 'resultJson', 'configJson', 'credential', 'credentials', 'credentialKey',
  'accessToken', 'refreshToken', 'privateKey', 'cookie', 'cookies', 'runtimeSessionId',
] as const;

/**
 * Beyond exact names: a folded key that contains any of these is refused, so
 * `githubToken`, `client_secret`, `dbPassword` or `x-api-key` cannot slip
 * past a list of spellings.
 */
export const SYNC_FORBIDDEN_FRAGMENTS = ['token', 'secret', 'password', 'apikey', 'credential', 'privatekey', 'cookie'] as const;

/**
 * Body fields that contain a fragment above and are not secrets. Exact keys,
 * folded. Anything new that trips a fragment has to be added here on purpose.
 */
export const SYNC_FRAGMENT_ALLOWED_KEYS = ['tokensIn', 'tokensOut', 'tokensCached', 'tokensCacheWrite'] as const;

const normKey = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, '');
const FORBIDDEN = new Set<string>(SYNC_FORBIDDEN_KEYS.map(normKey));
const FRAGMENT_ALLOWED = new Set<string>(SYNC_FRAGMENT_ALLOWED_KEYS.map(normKey));

export function isForbiddenSyncKey(key: string): boolean {
  const k = normKey(key);
  if (FORBIDDEN.has(k)) return true;
  if (FRAGMENT_ALLOWED.has(k)) return false;
  return SYNC_FORBIDDEN_FRAGMENTS.some((f) => k.includes(f));
}

/** Deepest a body may nest. Real bodies are a few levels; this bounds the walk. */
const MAX_DEPTH = 64;

/** Throws `forbidden_key` if any key, at any depth, is on the list. */
export function assertNoForbiddenKeys(value: unknown, path = 'body'): void {
  const stack: Array<{ v: unknown; path: string; depth: number }> = [{ v: value, path, depth: 0 }];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const { v, path: at, depth } = stack.pop()!;
    if (v === null || typeof v !== 'object') continue;
    if (seen.has(v)) continue;
    seen.add(v);
    if (depth > MAX_DEPTH) throw new SyncBodyError('invalid_body', `The body nests deeper than ${MAX_DEPTH} levels at ${at}.`);
    if (Array.isArray(v)) {
      v.forEach((x, i) => stack.push({ v: x, path: `${at}[${i}]`, depth: depth + 1 }));
      continue;
    }
    for (const [k, x] of Object.entries(v)) {
      if (isForbiddenSyncKey(k)) {
        throw new SyncBodyError('forbidden_key', `An item carried a field that never leaves a computer: ${at}.${k}`);
      }
      stack.push({ v: x, path: `${at}.${k}`, depth: depth + 1 });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Body schemas                                                        */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(200);
const deviceId = z.string().min(1).max(100);
const iso = z.string().min(1).max(40);
/** A status or kind word. Open-ended on purpose: a newer device's new status should not make every item unreadable. */
const word = z.string().min(1).max(60);
const count = z.number().int().nonnegative();
const usd = z.number().finite().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'is not a sha256');
/** As workflows.ts bounds a `server/tool` name, so every routine it accepts encodes. */
const toolName = z.string().min(1).max(MAX_TOOL_NAME_CHARS);

function fvOf<const F extends readonly [string, ...string[]]>(fields: F) {
  // zod 4: a record keyed by an enum needs every key; `fv` names only the fields this write changed.
  return z.partialRecord(z.enum(fields), z.tuple([count, deviceId]));
}

/** Unpadded, canonical base64url of exactly `bytes` bytes (the relay's strict decoder). */
function b64urlOf(bytes: number) {
  return z.string().refine((v) => {
    try {
      return base64urlDecode(v).length === bytes;
    } catch {
      return false;
    }
  }, `is not ${bytes} bytes of base64url`);
}
/** A SHA-256 digest in base64url, as crypto.ts writes blob ids and plaintext hashes. */
const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not a base64url digest');
const BLOB_CHUNK_BYTES = 1024 * 1024;
const MAX_BLOB_CHUNKS = 1024;

/**
 * Where a blob is (spec §3.3). Filled by A5; null until a blob is uploaded.
 * Mirrors `SyncBlobRef`/`isSyncBlobRef` in crypto.ts (#309) field for field:
 * `{id, key, salt, n, bytes, sha256Plain, mediaType?}`, with `n` the chunk
 * count for `bytes`.
 *
 * TODO(#309): once crypto.ts is on main, validate with its `isSyncBlobRef`
 * and use its `SyncBlobRef` type, and delete this schema and SyncBlobRefBody.
 * Named apart until then so the two never collide in core's index.
 */
export const syncBlobRefBodySchema = z
  .object({
    id: digest,
    key: b64urlOf(32),
    salt: b64urlOf(16),
    n: z.number().int().min(1).max(MAX_BLOB_CHUNKS),
    bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sha256Plain: digest,
    mediaType: z.string().max(255).optional(),
  })
  .strict()
  .refine((r) => r.n === Math.max(1, Math.ceil(r.bytes / BLOB_CHUNK_BYTES)), { message: 'n is not the chunk count for bytes', path: ['n'] });
export type SyncBlobRefBody = z.infer<typeof syncBlobRefBodySchema>;

/**
 * A link's address: http or https only, never file:, javascript:, data: or
 * anything else a viewer might open, and never with `user:password@` in it.
 */
const webUrl = z
  .string()
  .max(8_000)
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.username === '' && u.password === '';
    } catch {
      return false;
    }
  }, 'is not an http(s) address without credentials');

const workspaceBody = z
  .object({
    workspaceId: id,
    name: z.string().max(200),
    knowledgeMd: z.string().max(400_000),
    fv: fvOf(SYNC_LWW_FIELDS.workspace),
  })
  .strict();

export const SYNC_PLACEMENTS = ['computer', 'cloud'] as const;
const THINKING = ['quick', 'deliberate', 'deep'] as const;
const APPROVAL_POLICIES = ['ask_always', 'ask_on_write', 'auto'] as const;

const agentBody = z
  .object({
    workspaceId: id,
    id,
    name: z.string().max(200),
    avatar: z.string().max(500_000).nullable(),
    role: z.string().max(2_000),
    systemPrompt: z.string().max(200_000),
    modelPolicy: z.object({ primary: z.string().max(200), light: z.string().max(200), heavy: z.string().max(200).optional() }).strict(),
    approvalPolicy: z.enum(APPROVAL_POLICIES),
    budgetUsd: usd,
    archived: z.boolean(),
    thinkingDefault: z.enum(THINKING).nullable(),
    toolsOff: z.array(toolName).max(1_000),
    /** In place of `connector_ids` (local ids that mean nothing elsewhere), as packs do. */
    connectorKinds: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'is not a connector kind')).max(100),
    /** In place of `skill_ids`, as packs do. Skills themselves do not sync in phase 1. */
    skillSlugs: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a skill slug')).max(200),
    /** `cloud` is reserved for phase 3: decoded, never written (spec §1). */
    placement: z.enum(SYNC_PLACEMENTS),
    runnerDeviceId: deviceId.nullable(),
    createdAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.agent),
  })
  .strict();

const channelBody = z
  .object({
    workspaceId: id,
    id,
    kind: z.enum(['dm', 'channel']),
    name: z.string().max(200),
    memberBotIds: z.array(id).max(500),
    archived: z.boolean(),
    purpose: z.string().max(4_000),
    leadBotId: id.nullable(),
    proactive: z.boolean(),
    createdAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.channel),
  })
  .strict();

const threadBody = z
  .object({
    workspaceId: id,
    id,
    channelId: id,
    botId: id,
    title: z.string().max(2_000),
    status: z.enum(['open', 'archived']),
    clearedAt: iso.nullable(),
    createdAt: iso,
    lastActiveAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.thread),
  })
  .strict();

const leaseBody = z
  .object({ workspaceId: id, threadId: id, deviceId, until: count, n: count })
  .strict();

const attachmentBody = z
  .object({
    id,
    kind: z.enum(['image', 'text']),
    name: z.string().max(500),
    mediaType: z.string().max(200),
    bytes: count,
    sha256,
    createdAt: iso,
    blobRef: syncBlobRefBodySchema.nullable(),
  })
  .strict();

const messageBody = z
  .object({
    workspaceId: id,
    id,
    threadId: id,
    authorKind: z.enum(['human', 'bot', 'system']),
    authorId: id,
    bodyMd: z.string().max(1_000_000),
    handoffFromBotId: id.nullable(),
    parentId: id.nullable(),
    decidedAt: iso.nullable(),
    createdAt: iso,
    attachments: z.array(attachmentBody).max(100),
  })
  .strict();

const stepBody = z
  .object({
    id,
    ordinal: count,
    kind: word,
    summary: z.string().max(20_000),
    model: z.string().max(200).nullable(),
    tokensIn: count,
    tokensOut: count,
    tokensCached: count,
    costUsd: usd,
    latencyMs: count,
    createdAt: iso,
  })
  .strict();

const runBody = z
  .object({
    workspaceId: id,
    id,
    threadId: id,
    messageId: id,
    botId: id,
    status: word,
    initiator: word,
    routineId: id.nullable(),
    tokensIn: count,
    tokensOut: count,
    tokensCached: count,
    tokensCacheWrite: count,
    costUsd: usd,
    startedAt: iso,
    endedAt: iso.nullable(),
    /** The only device that writes this item (spec §5.3). */
    runnerDeviceId: deviceId,
    /** Summaries only: tool arguments and results stay on the computer (spec §10.2). */
    steps: z.array(stepBody).max(5_000),
  })
  .strict();

/** `RelayCard` (relay/protocol.ts) as a schema. The type check below keeps the two in step. */
const relayCardSchema = z
  .object({
    v: z.literal(1),
    approvalId: id,
    requestId: z.string().min(1).max(200),
    runId: id,
    botName: z.string().max(200),
    kind: word,
    heading: z.string().max(4_000),
    target: z.string().max(20_000),
    detail: z.string().max(200_000),
    whatsNew: z.array(z.string().max(2_000)).max(50),
    money: z.boolean(),
    createdAt: count,
    expiresAt: count,
    truncated: z.boolean(),
    salt: z.string().min(1).max(100),
  })
  .strict();

const approvalBody = z
  .object({
    workspaceId: id,
    threadId: id,
    botId: id,
    /** What the person is asked, as prepared for the relay. `card.approvalId` is the local approval id. */
    card: relayCardSchema,
    cardDigest: z.string().min(1).max(100),
    runnerDeviceId: deviceId,
    state: z.enum(['pending', 'granted', 'denied', 'expired']),
    decidedAt: iso.nullable(),
    decidedBy: z
      .object({ name: z.string().max(200).nullable(), via: word.nullable(), label: z.string().max(200).nullable() })
      .strict()
      .nullable(),
  })
  .strict();

/**
 * Placeholder: the body is the `SignedSyncDecision` itself (spec §6), validated
 * by `acceptSyncDecision` in crypto.ts (#309). Only the forbidden-key guard and
 * "a JSON object" are checked here.
 */
const decisionBody = z.record(z.string(), z.unknown());

const artifactBody = z
  .object({
    workspaceId: id,
    id,
    runId: id,
    messageId: id.nullable(),
    kind: z.enum(['file', 'link', 'diff', 'table', 'app']),
    title: z.string().max(2_000),
    name: z.string().max(500),
    mediaType: z.string().max(200),
    bytes: count,
    sha256: z.string().max(64),
    seriesId: id.nullable(),
    version: z.number().int().min(1),
    author: z.enum(['bot', 'person']),
    /** A link artifact's address. Every other kind's `uri` is a local path or payload, which stays. */
    url: webUrl.nullable(),
    createdAt: iso,
    blobRef: syncBlobRefBodySchema.nullable(),
  })
  .strict();

const MEMORY_KINDS = ['fact', 'preference', 'decision', 'lesson', 'taste', 'episode'] as const;

const memoryBody = z
  .object({
    workspaceId: id,
    id,
    scope: z.enum(['agent', 'workspace']),
    scopeId: id,
    kind: z.enum(MEMORY_KINDS),
    text: z.string().max(20_000),
    pinned: z.boolean(),
    forgottenAt: iso.nullable(),
    createdAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.memory),
  })
  .strict();

/** `WorkflowStep` (core canvas.ts) as a schema, exactly; the type checks below keep the two in step. */
const workflowStepBody = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'is not a step id'),
    title: z.string().max(MAX_STEP_TITLE),
    instructionMd: z.string().min(1).max(MAX_STEP_INSTRUCTION),
    botId: id.nullable(),
    toolAllowlist: z.array(toolName).max(MAX_STEP_TOOLS).nullable(),
    approval: z.enum(APPROVAL_POLICIES).nullable(),
    onlyIf: z.string().max(MAX_STEP_CONDITION).nullable(),
    forEach: z.string().max(MAX_STEP_CONDITION).nullable(),
  })
  .strict();

/** `TriggerCondition` (core domain.ts) as a schema, exactly. */
const triggerConditionBody = z
  .object({
    field: z.string().min(1).max(200),
    op: z.enum(['equals', 'not_equals', 'contains', 'not_contains', 'exists', 'matches', 'gt', 'lt']),
    value: z.string().max(2_000).optional(),
  })
  .strict();

const routineBody = z
  .object({
    workspaceId: id,
    id,
    botId: id,
    name: z.string().max(200),
    instructionMd: z.string().max(50_000),
    toolAllowlist: z.array(toolName).max(500),
    scheduleCron: z.string().max(120).nullable(),
    timezone: z.string().max(100).nullable(),
    /** As written on the device that made it. Another computer turns it off on arrival (spec §3.1). */
    enabled: z.boolean(),
    postChannelId: id.nullable(),
    catchUp: z.enum(['ask', 'once', 'all', 'skip']),
    sourceThreadId: id.nullable(),
    /** A workflow's steps (core canvas.ts); null for a single-instruction routine. */
    steps: z.array(workflowStepBody).min(1).max(MAX_WORKFLOW_STEPS).nullable(),
    createdAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.routine),
  })
  .strict();

const triggerBody = z
  .object({
    workspaceId: id,
    id,
    botId: id,
    name: z.string().max(200),
    triggerKind: word,
    source: word,
    instructionMd: z.string().max(50_000),
    toolAllowlist: z.array(toolName).max(500),
    repoFilter: z.string().max(200).nullable(),
    actorLogin: z.string().max(100).nullable(),
    enabled: z.boolean(),
    filter: z
      .object({ match: z.enum(['all', 'any']), conditions: z.array(triggerConditionBody).max(100) })
      .strict(),
    postChannelId: id.nullable(),
    maxPerMinute: count,
    maxPerDay: count,
    sourceThreadId: id.nullable(),
    createdAt: iso,
    fv: fvOf(SYNC_LWW_FIELDS.trigger),
  })
  .strict();

const inboxMessageBody = z
  .object({
    workspaceId: id,
    /** The device that should act on it. */
    to: deviceId,
    threadId: id,
    botId: id,
    bodyMd: z.string().max(1_000_000),
    attachments: z
      .array(z.object({ name: z.string().max(500), mediaType: z.string().max(200), bytes: count, blobRef: syncBlobRefBodySchema }).strict())
      .max(100),
    sentAt: count,
  })
  .strict();

/**
 * Placeholder: `{epochs, ik, roster}` (spec §2.5), validated by
 * `parseSyncKeyring` in crypto.ts (#309). Only "a JSON object" here.
 */
const keyringBody = z.record(z.string(), z.unknown());

export const SYNC_BODY_SCHEMAS = {
  workspace: workspaceBody,
  agent: agentBody,
  channel: channelBody,
  thread: threadBody,
  lease: leaseBody,
  message: messageBody,
  run: runBody,
  approval: approvalBody,
  decision: decisionBody,
  artifact: artifactBody,
  memory: memoryBody,
  routine: routineBody,
  trigger: triggerBody,
  inbox_message: inboxMessageBody,
  keyring: keyringBody,
} as const satisfies Record<SyncBodyKind, z.ZodTypeAny>;

export type SyncBodies = { [K in SyncBodyKind]: z.infer<(typeof SYNC_BODY_SCHEMAS)[K]> };
export type SyncBody<K extends SyncBodyKind> = SyncBodies[K];

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _card: Same<z.infer<typeof relayCardSchema>, RelayCard> = true;
const _step: Same<z.infer<typeof workflowStepBody>, WorkflowStep> = true;
const _condition: Same<z.infer<typeof triggerConditionBody>, TriggerCondition> = true;
void [_card, _step, _condition];

/** Validate a body for its kind: forbidden keys first, then the strict schema. Throws `SyncBodyError`. */
export function parseSyncBody<K extends SyncBodyKind>(kind: K, body: unknown): SyncBodies[K] {
  const schema = SYNC_BODY_SCHEMAS[kind] as z.ZodTypeAny | undefined;
  if (!schema) throw new SyncBodyError('invalid_body', `Not an item kind: ${String(kind)}`);
  assertNoForbiddenKeys(body);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? issue.path.join('.') : 'body';
    throw new SyncBodyError('invalid_body', `A ${kind} item is not valid at ${where}: ${issue?.message ?? 'unknown problem'}`);
  }
  assertNoForbiddenKeys(parsed.data);
  return parsed.data as SyncBodies[K];
}

export function safeParseSyncBody<K extends SyncBodyKind>(
  kind: K,
  body: unknown,
): { ok: true; body: SyncBodies[K] } | { ok: false; code: SyncBodyProblem; problem: string } {
  try {
    return { ok: true, body: parseSyncBody(kind, body) };
  } catch (e) {
    if (e instanceof SyncBodyError) return { ok: false, code: e.code, problem: e.message };
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Source rows                                                         */
/* ------------------------------------------------------------------ */

/**
 * The columns each encoder reads, by table (packages/store/src/schema.ts).
 * Anything not listed is local to the computer. Values are SQLite's storage
 * form: 0/1 for booleans, JSON text for lists and objects.
 */
export const SYNC_SOURCE_COLUMNS = {
  workspace: { workspace: ['id', 'name', 'knowledge_md'] },
  agent: {
    bot: [
      'id', 'name', 'avatar', 'role', 'system_prompt', 'model_policy', 'approval_policy', 'budget_usd', 'archived',
      'thinking_default', 'tools_off', 'created_at', 'runtime',
    ],
  },
  channel: {
    channel: ['id', 'kind', 'name', 'member_bot_ids', 'archived', 'purpose', 'lead_bot_id', 'proactive', 'created_at'],
  },
  thread: { thread: ['id', 'channel_id', 'bot_id', 'title', 'status', 'cleared_at', 'created_at', 'last_active_at'] },
  message: {
    message: ['id', 'thread_id', 'author_kind', 'author_id', 'body_md', 'handoff_from_bot_id', 'parent_id', 'decided_at', 'created_at'],
    attachment: ['id', 'message_id', 'kind', 'name', 'media_type', 'bytes', 'sha256', 'created_at'],
  },
  run: {
    run: [
      'id', 'thread_id', 'message_id', 'bot_id', 'status', 'initiator', 'routine_id', 'tokens_in', 'tokens_out',
      'tokens_cached', 'tokens_cache_write', 'cost_usd', 'started_at', 'ended_at',
    ],
    step: [
      'id', 'run_id', 'ordinal', 'kind', 'summary', 'model', 'tokens_in', 'tokens_out', 'tokens_cached', 'cost_usd',
      'latency_ms', 'created_at',
    ],
  },
  approval: {
    approval: [
      'id', 'run_id', 'thread_id', 'bot_id', 'request_id', 'state', 'decided_at', 'decided_by_name', 'decided_via',
      'decided_via_label',
    ],
  },
  artifact: {
    artifact: [
      'id', 'run_id', 'message_id', 'kind', 'title', 'name', 'media_type', 'bytes', 'sha256', 'series_id', 'version',
      'author', 'uri', 'created_at',
    ],
  },
  memory: { memory_item: ['id', 'scope', 'scope_id', 'kind', 'text', 'pinned', 'forgotten_at', 'created_at'] },
  routine: {
    routine: [
      'id', 'bot_id', 'name', 'instruction_md', 'tool_allowlist', 'schedule_cron', 'timezone', 'enabled',
      'post_channel_id', 'catch_up', 'source_thread_id', 'steps_json', 'created_at',
    ],
  },
  trigger: {
    trigger: [
      'id', 'bot_id', 'name', 'kind', 'source', 'instruction_md', 'tool_allowlist', 'repo_filter', 'actor_login',
      'enabled', 'filter_json', 'post_channel_id', 'max_per_minute', 'max_per_day', 'source_thread_id', 'created_at',
    ],
  },
} as const satisfies Record<SyncRowKind, Record<string, readonly string[]>>;

export interface SyncWorkspaceCols { id: string; name: string; knowledge_md: string }
export interface SyncBotCols {
  id: string; name: string; avatar: string | null; role: string; system_prompt: string; model_policy: string;
  approval_policy: string; budget_usd: number; archived: number; thinking_default: string | null; tools_off: string;
  created_at: string;
  /**
   * What runs the agent (Bot.runtime, migration 60): null for the workspace's,
   * or an outside agent's `acp:<id>`. Not a field of its own on the wire: it
   * travels in `modelPolicy.primary`, the spelling every earlier Lobstack reads.
   */
  runtime?: string | null;
}
export interface SyncChannelCols {
  id: string; kind: string; name: string; member_bot_ids: string; archived: number; purpose: string;
  lead_bot_id: string | null; proactive: number; created_at: string;
}
export interface SyncThreadCols {
  id: string; channel_id: string; bot_id: string; title: string; status: string; cleared_at: string | null;
  created_at: string; last_active_at: string;
}
export interface SyncMessageCols {
  id: string; thread_id: string; author_kind: string; author_id: string; body_md: string;
  handoff_from_bot_id: string | null; parent_id: string | null; decided_at: string | null; created_at: string;
}
export interface SyncAttachmentCols {
  id: string; message_id: string; kind: string; name: string; media_type: string; bytes: number; sha256: string;
  created_at: string;
}
export interface SyncRunCols {
  id: string; thread_id: string; message_id: string; bot_id: string; status: string; initiator: string;
  routine_id: string | null; tokens_in: number; tokens_out: number; tokens_cached: number; tokens_cache_write: number;
  cost_usd: number; started_at: string; ended_at: string | null;
}
export interface SyncStepCols {
  id: string; run_id: string; ordinal: number; kind: string; summary: string; model: string | null; tokens_in: number;
  tokens_out: number; tokens_cached: number; cost_usd: number; latency_ms: number; created_at: string;
}
export interface SyncApprovalCols {
  id: string; run_id: string; thread_id: string; bot_id: string; request_id: string; state: string;
  decided_at: string | null; decided_by_name: string | null; decided_via: string | null; decided_via_label: string | null;
}
export interface SyncArtifactCols {
  id: string; run_id: string; message_id: string | null; kind: string; title: string; name: string; media_type: string;
  bytes: number; sha256: string; series_id: string | null; version: number; author: string; uri: string;
  created_at: string;
}
export interface SyncMemoryCols {
  id: string; scope: string; scope_id: string; kind: string; text: string; pinned: number; forgotten_at: string | null;
  created_at: string;
}
export interface SyncRoutineCols {
  id: string; bot_id: string; name: string; instruction_md: string; tool_allowlist: string; schedule_cron: string | null;
  timezone: string | null; enabled: number; post_channel_id: string | null; catch_up: string;
  source_thread_id: string | null; steps_json: string | null; created_at: string;
}
export interface SyncTriggerCols {
  id: string; bot_id: string; name: string; kind: string; source: string; instruction_md: string; tool_allowlist: string;
  repo_filter: string | null; actor_login: string | null; enabled: number; filter_json: string;
  post_channel_id: string | null; max_per_minute: number; max_per_day: number; source_thread_id: string | null;
  created_at: string;
}

/* Each interface names exactly its allow-list: a column added to one and not the other fails to compile. */
type Cols<K extends SyncRowKind, T extends string> = (typeof SYNC_SOURCE_COLUMNS)[K] extends Record<T, readonly (infer C)[]> ? C : never;
const _cols: [
  Same<keyof SyncWorkspaceCols, Cols<'workspace', 'workspace'>>,
  Same<keyof SyncBotCols, Cols<'agent', 'bot'>>,
  Same<keyof SyncChannelCols, Cols<'channel', 'channel'>>,
  Same<keyof SyncThreadCols, Cols<'thread', 'thread'>>,
  Same<keyof SyncMessageCols, Cols<'message', 'message'>>,
  Same<keyof SyncAttachmentCols, Cols<'message', 'attachment'>>,
  Same<keyof SyncRunCols, Cols<'run', 'run'>>,
  Same<keyof SyncStepCols, Cols<'run', 'step'>>,
  Same<keyof SyncApprovalCols, Cols<'approval', 'approval'>>,
  Same<keyof SyncArtifactCols, Cols<'artifact', 'artifact'>>,
  Same<keyof SyncMemoryCols, Cols<'memory', 'memory_item'>>,
  Same<keyof SyncRoutineCols, Cols<'routine', 'routine'>>,
  Same<keyof SyncTriggerCols, Cols<'trigger', 'trigger'>>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true];
void _cols;

/**
 * What an encoder takes and a decoder gives back: the rows (allow-listed
 * columns only) plus what is not a column (resolved connector kinds, the
 * runner, the card, blob refs, field versions). Symmetric on purpose:
 * `decodeSyncItem(k, encodeSyncItem(k, s))` is `s` cut to its allow-lists.
 */
export interface SyncSources {
  workspace: { workspaceId: string; workspace: SyncWorkspaceCols; fv: SyncFieldVersions };
  agent: {
    workspaceId: string;
    bot: SyncBotCols;
    connectorKinds: string[];
    skillSlugs: string[];
    placement: (typeof SYNC_PLACEMENTS)[number];
    runnerDeviceId: string | null;
    fv: SyncFieldVersions;
  };
  channel: { workspaceId: string; channel: SyncChannelCols; fv: SyncFieldVersions };
  thread: { workspaceId: string; thread: SyncThreadCols; fv: SyncFieldVersions };
  message: { workspaceId: string; message: SyncMessageCols; attachments: { attachment: SyncAttachmentCols; blobRef: SyncBlobRefBody | null }[] };
  run: { workspaceId: string; run: SyncRunCols; steps: SyncStepCols[]; runnerDeviceId: string };
  approval: { workspaceId: string; approval: SyncApprovalCols; card: RelayCard; cardDigest: string; runnerDeviceId: string };
  artifact: { workspaceId: string; artifact: SyncArtifactCols; blobRef: SyncBlobRefBody | null };
  memory: { workspaceId: string; memory: SyncMemoryCols; fv: SyncFieldVersions };
  routine: { workspaceId: string; routine: SyncRoutineCols; fv: SyncFieldVersions };
  trigger: { workspaceId: string; trigger: SyncTriggerCols; fv: SyncFieldVersions };
}

/* ------------------------------------------------------------------ */
/* Encode and decode                                                   */
/* ------------------------------------------------------------------ */

function jsonCol(text: string | null, column: string): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new SyncBodyError('invalid_row', `The column ${column} is not JSON.`);
  }
}
const bool = (n: number): boolean => n === 1;
const bit = (b: boolean): number => (b ? 1 : 0);
const same = (a: string, b: string, what: string): void => {
  if (a !== b) throw new SyncBodyError('invalid_row', `${what} do not match.`);
};

type Encoders = { [K in SyncRowKind]: (s: SyncSources[K]) => unknown };
type Decoders = { [K in SyncRowKind]: (b: SyncBodies[K]) => SyncSources[K] };

const ENCODERS: Encoders = {
  workspace: ({ workspaceId, workspace: w, fv }) => {
    same(w.id, workspaceId, 'The workspace id and the workspace row');
    return { workspaceId, name: w.name, knowledgeMd: w.knowledge_md, fv };
  },
  agent: ({ workspaceId, bot: b, connectorKinds, skillSlugs, placement, runnerDeviceId, fv }) => {
    if (placement === 'cloud') throw new SyncBodyError('refused', 'Cloud placement is reserved for a later phase.');
    return {
      workspaceId,
      id: b.id,
      name: b.name,
      avatar: b.avatar,
      role: b.role,
      systemPrompt: b.system_prompt,
      modelPolicy: legacyModelPolicy({ modelPolicy: jsonCol(b.model_policy, 'bot.model_policy') as ModelPolicy, runtime: b.runtime ?? null }),
      approvalPolicy: b.approval_policy,
      budgetUsd: b.budget_usd,
      archived: bool(b.archived),
      thinkingDefault: b.thinking_default,
      toolsOff: jsonCol(b.tools_off, 'bot.tools_off'),
      connectorKinds,
      skillSlugs,
      placement,
      runnerDeviceId,
      createdAt: b.created_at,
      fv,
    };
  },
  channel: ({ workspaceId, channel: c, fv }) => ({
    workspaceId,
    id: c.id,
    kind: c.kind,
    name: c.name,
    memberBotIds: jsonCol(c.member_bot_ids, 'channel.member_bot_ids'),
    archived: bool(c.archived),
    purpose: c.purpose,
    leadBotId: c.lead_bot_id,
    proactive: bool(c.proactive),
    createdAt: c.created_at,
    fv,
  }),
  thread: ({ workspaceId, thread: t, fv }) => ({
    workspaceId,
    id: t.id,
    channelId: t.channel_id,
    botId: t.bot_id,
    title: t.title,
    status: t.status,
    clearedAt: t.cleared_at,
    createdAt: t.created_at,
    lastActiveAt: t.last_active_at,
    fv,
  }),
  message: ({ workspaceId, message: m, attachments }) => ({
    workspaceId,
    id: m.id,
    threadId: m.thread_id,
    authorKind: m.author_kind,
    authorId: m.author_id,
    bodyMd: m.body_md,
    handoffFromBotId: m.handoff_from_bot_id,
    parentId: m.parent_id,
    decidedAt: m.decided_at,
    createdAt: m.created_at,
    attachments: attachments.map(({ attachment: a, blobRef }) => {
      same(a.message_id, m.id, 'An attachment and its message');
      return {
        id: a.id,
        kind: a.kind,
        name: a.name,
        mediaType: a.media_type,
        bytes: a.bytes,
        sha256: a.sha256,
        createdAt: a.created_at,
        blobRef,
      };
    }),
  }),
  run: ({ workspaceId, run: r, steps, runnerDeviceId }) => ({
    workspaceId,
    id: r.id,
    threadId: r.thread_id,
    messageId: r.message_id,
    botId: r.bot_id,
    status: r.status,
    initiator: r.initiator,
    routineId: r.routine_id,
    tokensIn: r.tokens_in,
    tokensOut: r.tokens_out,
    tokensCached: r.tokens_cached,
    tokensCacheWrite: r.tokens_cache_write,
    costUsd: r.cost_usd,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    runnerDeviceId,
    steps: [...steps]
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((s) => {
        same(s.run_id, r.id, 'A step and its run');
        return {
          id: s.id,
          ordinal: s.ordinal,
          kind: s.kind,
          summary: s.summary,
          model: s.model,
          tokensIn: s.tokens_in,
          tokensOut: s.tokens_out,
          tokensCached: s.tokens_cached,
          costUsd: s.cost_usd,
          latencyMs: s.latency_ms,
          createdAt: s.created_at,
        };
      }),
  }),
  approval: ({ workspaceId, approval: a, card, cardDigest, runnerDeviceId }) => {
    same(card.approvalId, a.id, 'The card and the approval');
    same(card.requestId, a.request_id, "The card's request and the approval's");
    same(card.runId, a.run_id, "The card's run and the approval's");
    const decided = a.decided_by_name !== null || a.decided_via !== null || a.decided_via_label !== null;
    return {
      workspaceId,
      threadId: a.thread_id,
      botId: a.bot_id,
      card,
      cardDigest,
      runnerDeviceId,
      state: a.state,
      decidedAt: a.decided_at,
      decidedBy: decided ? { name: a.decided_by_name, via: a.decided_via, label: a.decided_via_label } : null,
    };
  },
  artifact: ({ workspaceId, artifact: a, blobRef }) => ({
    workspaceId,
    id: a.id,
    runId: a.run_id,
    messageId: a.message_id,
    kind: a.kind,
    title: a.title,
    name: a.name,
    mediaType: a.media_type,
    bytes: a.bytes,
    sha256: a.sha256,
    seriesId: a.series_id,
    version: a.version,
    author: a.author,
    url: a.kind === 'link' ? a.uri : null,
    createdAt: a.created_at,
    blobRef,
  }),
  memory: ({ workspaceId, memory: m, fv }) => {
    if (m.scope !== 'bot' && m.scope !== 'workspace') {
      throw new SyncBodyError('refused', `A ${m.scope} memory stays on this computer.`);
    }
    return {
      workspaceId,
      id: m.id,
      scope: m.scope === 'bot' ? 'agent' : 'workspace',
      scopeId: m.scope_id,
      kind: m.kind,
      text: m.text,
      pinned: bool(m.pinned),
      forgottenAt: m.forgotten_at,
      createdAt: m.created_at,
      fv,
    };
  },
  routine: ({ workspaceId, routine: r, fv }) => ({
    workspaceId,
    id: r.id,
    botId: r.bot_id,
    name: r.name,
    instructionMd: r.instruction_md,
    toolAllowlist: jsonCol(r.tool_allowlist, 'routine.tool_allowlist'),
    scheduleCron: r.schedule_cron,
    timezone: r.timezone,
    enabled: bool(r.enabled),
    postChannelId: r.post_channel_id,
    catchUp: r.catch_up,
    sourceThreadId: r.source_thread_id,
    steps: jsonCol(r.steps_json, 'routine.steps_json'),
    createdAt: r.created_at,
    fv,
  }),
  trigger: ({ workspaceId, trigger: t, fv }) => ({
    workspaceId,
    id: t.id,
    botId: t.bot_id,
    name: t.name,
    triggerKind: t.kind,
    source: t.source,
    instructionMd: t.instruction_md,
    toolAllowlist: jsonCol(t.tool_allowlist, 'trigger.tool_allowlist'),
    repoFilter: t.repo_filter,
    actorLogin: t.actor_login,
    enabled: bool(t.enabled),
    filter: jsonCol(t.filter_json, 'trigger.filter_json'),
    postChannelId: t.post_channel_id,
    maxPerMinute: t.max_per_minute,
    maxPerDay: t.max_per_day,
    sourceThreadId: t.source_thread_id,
    createdAt: t.created_at,
    fv,
  }),
};

const fvOut = (fv: Partial<Record<string, [number, string]>>): SyncFieldVersions => {
  const out: SyncFieldVersions = {};
  for (const [k, v] of Object.entries(fv)) if (v) out[k] = [v[0], v[1]];
  return out;
};

const DECODERS: Decoders = {
  workspace: (b) => ({
    workspaceId: b.workspaceId,
    workspace: { id: b.workspaceId, name: b.name, knowledge_md: b.knowledgeMd },
    fv: fvOut(b.fv),
  }),
  agent: (b) => {
    // The old spelling on the wire (an outside agent in `primary`), today's in the row.
    const shaped = normalizeBotRuntime({ modelPolicy: b.modelPolicy as ModelPolicy, runtime: null });
    return {
    workspaceId: b.workspaceId,
    bot: {
      id: b.id,
      name: b.name,
      avatar: b.avatar,
      role: b.role,
      system_prompt: b.systemPrompt,
      model_policy: JSON.stringify(shaped.modelPolicy),
      runtime: shaped.runtime ?? null,
      approval_policy: b.approvalPolicy,
      budget_usd: b.budgetUsd,
      archived: bit(b.archived),
      thinking_default: b.thinkingDefault,
      tools_off: JSON.stringify(b.toolsOff),
      created_at: b.createdAt,
    },
    connectorKinds: b.connectorKinds,
    skillSlugs: b.skillSlugs,
    placement: b.placement,
    runnerDeviceId: b.runnerDeviceId,
    fv: fvOut(b.fv),
    };
  },
  channel: (b) => ({
    workspaceId: b.workspaceId,
    channel: {
      id: b.id,
      kind: b.kind,
      name: b.name,
      member_bot_ids: JSON.stringify(b.memberBotIds),
      archived: bit(b.archived),
      purpose: b.purpose,
      lead_bot_id: b.leadBotId,
      proactive: bit(b.proactive),
      created_at: b.createdAt,
    },
    fv: fvOut(b.fv),
  }),
  thread: (b) => ({
    workspaceId: b.workspaceId,
    thread: {
      id: b.id,
      channel_id: b.channelId,
      bot_id: b.botId,
      title: b.title,
      status: b.status,
      cleared_at: b.clearedAt,
      created_at: b.createdAt,
      last_active_at: b.lastActiveAt,
    },
    fv: fvOut(b.fv),
  }),
  message: (b) => ({
    workspaceId: b.workspaceId,
    message: {
      id: b.id,
      thread_id: b.threadId,
      author_kind: b.authorKind,
      author_id: b.authorId,
      body_md: b.bodyMd,
      handoff_from_bot_id: b.handoffFromBotId,
      parent_id: b.parentId,
      decided_at: b.decidedAt,
      created_at: b.createdAt,
    },
    attachments: b.attachments.map((a) => ({
      attachment: {
        id: a.id,
        message_id: b.id,
        kind: a.kind,
        name: a.name,
        media_type: a.mediaType,
        bytes: a.bytes,
        sha256: a.sha256,
        created_at: a.createdAt,
      },
      blobRef: a.blobRef,
    })),
  }),
  run: (b) => ({
    workspaceId: b.workspaceId,
    run: {
      id: b.id,
      thread_id: b.threadId,
      message_id: b.messageId,
      bot_id: b.botId,
      status: b.status,
      initiator: b.initiator,
      routine_id: b.routineId,
      tokens_in: b.tokensIn,
      tokens_out: b.tokensOut,
      tokens_cached: b.tokensCached,
      tokens_cache_write: b.tokensCacheWrite,
      cost_usd: b.costUsd,
      started_at: b.startedAt,
      ended_at: b.endedAt,
    },
    steps: b.steps.map((s) => ({
      id: s.id,
      run_id: b.id,
      ordinal: s.ordinal,
      kind: s.kind,
      summary: s.summary,
      model: s.model,
      tokens_in: s.tokensIn,
      tokens_out: s.tokensOut,
      tokens_cached: s.tokensCached,
      cost_usd: s.costUsd,
      latency_ms: s.latencyMs,
      created_at: s.createdAt,
    })),
    runnerDeviceId: b.runnerDeviceId,
  }),
  approval: (b) => ({
    workspaceId: b.workspaceId,
    approval: {
      id: b.card.approvalId,
      run_id: b.card.runId,
      thread_id: b.threadId,
      bot_id: b.botId,
      request_id: b.card.requestId,
      state: b.state,
      decided_at: b.decidedAt,
      decided_by_name: b.decidedBy?.name ?? null,
      decided_via: b.decidedBy?.via ?? null,
      decided_via_label: b.decidedBy?.label ?? null,
    },
    card: b.card,
    cardDigest: b.cardDigest,
    runnerDeviceId: b.runnerDeviceId,
  }),
  artifact: (b) => ({
    workspaceId: b.workspaceId,
    artifact: {
      id: b.id,
      run_id: b.runId,
      message_id: b.messageId,
      kind: b.kind,
      title: b.title,
      name: b.name,
      media_type: b.mediaType,
      bytes: b.bytes,
      sha256: b.sha256,
      series_id: b.seriesId,
      version: b.version,
      author: b.author,
      uri: b.kind === 'link' ? (b.url ?? '') : '',
      created_at: b.createdAt,
    },
    blobRef: b.blobRef,
  }),
  memory: (b) => ({
    workspaceId: b.workspaceId,
    memory: {
      id: b.id,
      scope: b.scope === 'agent' ? 'bot' : 'workspace',
      scope_id: b.scopeId,
      kind: b.kind,
      text: b.text,
      pinned: bit(b.pinned),
      forgotten_at: b.forgottenAt,
      created_at: b.createdAt,
    },
    fv: fvOut(b.fv),
  }),
  routine: (b) => ({
    workspaceId: b.workspaceId,
    routine: {
      id: b.id,
      bot_id: b.botId,
      name: b.name,
      instruction_md: b.instructionMd,
      tool_allowlist: JSON.stringify(b.toolAllowlist),
      schedule_cron: b.scheduleCron,
      timezone: b.timezone,
      enabled: bit(b.enabled),
      post_channel_id: b.postChannelId,
      catch_up: b.catchUp,
      source_thread_id: b.sourceThreadId,
      steps_json: b.steps === null ? null : JSON.stringify(b.steps),
      created_at: b.createdAt,
    },
    fv: fvOut(b.fv),
  }),
  trigger: (b) => ({
    workspaceId: b.workspaceId,
    trigger: {
      id: b.id,
      bot_id: b.botId,
      name: b.name,
      kind: b.triggerKind,
      source: b.source,
      instruction_md: b.instructionMd,
      tool_allowlist: JSON.stringify(b.toolAllowlist),
      repo_filter: b.repoFilter,
      actor_login: b.actorLogin,
      enabled: bit(b.enabled),
      filter_json: JSON.stringify(b.filter),
      post_channel_id: b.postChannelId,
      max_per_minute: b.maxPerMinute,
      max_per_day: b.maxPerDay,
      source_thread_id: b.sourceThreadId,
      created_at: b.createdAt,
    },
    fv: fvOut(b.fv),
  }),
};

/**
 * Rows to a validated body. Throws `SyncBodyError`: `invalid_row` for rows
 * that do not make a body, `refused` for what phase 1 must not write,
 * `invalid_body`/`forbidden_key` if the result fails its own schema.
 */
export function encodeSyncItem<K extends SyncRowKind>(kind: K, source: SyncSources[K]): SyncBodies[K] {
  const encode = ENCODERS[kind] as ((s: SyncSources[K]) => unknown) | undefined;
  if (!encode) throw new SyncBodyError('invalid_row', `Not a row-backed item kind: ${String(kind)}`);
  return parseSyncBody(kind, encode(source));
}

/**
 * A received body to the rows it stands for (allow-listed columns only) plus
 * the rest of its source. Validates first; never returns a partial result.
 */
export function decodeSyncItem<K extends SyncRowKind>(kind: K, body: unknown): SyncSources[K] {
  const decode = DECODERS[kind] as ((b: SyncBodies[K]) => SyncSources[K]) | undefined;
  if (!decode) throw new SyncBodyError('invalid_body', `Not a row-backed item kind: ${String(kind)}`);
  return decode(parseSyncBody(kind, body));
}
