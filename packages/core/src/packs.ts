/**
 * Packs: a workspace's bots, skills and routines as one portable file.
 *
 * WHAT A PACK IS FOR
 *
 * Shared workspaces (docs/specs/shared-workspaces.md) keep two people's bots in
 * step through lobstack.ai, and a file export is the escape hatch that works
 * without an account. Both move the same thing, so both use this format: the
 * sync routes carry one `PackItem` at a time, and a file carries a whole `Pack`.
 *
 * WHAT IS NEVER IN ONE
 *
 * Anything that only means something on one computer, or that would hand over
 * access rather than describe a job:
 *
 *   - local ids (connector ids, skill ids, repo ids). A bot names connector
 *     KINDS and skill SLUGS instead, the shape the built-in templates already
 *     use (templates.ts), and the importing machine maps them to its own;
 *   - credentials, tokens, vault references and browser sign-ins;
 *   - the bot's notes (`Bot.profileMd`). Its `remember` tool writes facts from
 *     private conversations there, and conversations stay on each machine;
 *   - conversations, runs, approvals, files and repositories.
 *
 * The schemas below strip unknown fields rather than refuse them, so a file
 * edited by hand to carry `connectorIds` or a token loses them on the way in.
 *
 * THE GUARD
 *
 * The rest of this file is the rule Brandon approved for shared bots: a
 * teammate's change can never make a bot on YOUR machine ask you less. A change
 * that loosens (approvals, a wider tool list, a higher budget, a routine turned
 * on, a new connector) arrives as a `PackSuggestion` the person accepts or
 * ignores. A change that tightens applies straight away. A delete is always a
 * choice. The hard rules in `applyApprovalPolicy` (money asks every time,
 * scheduled runs never run commands) are code, not settings, so no pack can
 * reach them.
 */

import { z } from 'zod';
import { avatarProblem } from './avatars.js';
import type { ApprovalKind, ApprovalPolicy, GithubTriggerKind } from './domain.js';
import { applyApprovalPolicy } from './prompt.js';
import type { PermissionAsk } from './runtime.js';

/* ------------------------------------------------------------------ */
/* Format                                                              */
/* ------------------------------------------------------------------ */

/** The format this build writes and reads. A file saying more is from a newer app. */
export const PACK_FORMAT = 1;

/** A file bigger than this is refused before it is parsed. */
export const PACK_MAX_BYTES = 5 * 1024 * 1024;

/** The most items one file may carry. */
export const PACK_MAX_ITEMS = 500;

/** What a saved pack is called on disk: `engineering.lobstack.json`. */
export const PACK_FILE_SUFFIX = '.lobstack.json';

/** Every kind of item a pack can carry. */
export const PACK_ITEM_KINDS = [
  'bot',
  'skill',
  'template',
  'knowledge',
  'routine',
  'trigger',
  'connector',
] as const;
export type PackItemKind = (typeof PACK_ITEM_KINDS)[number];

/** The approval policies this format knows, as the app spells them. */
export const PACK_APPROVAL_POLICIES = ['ask_always', 'ask_on_write', 'auto'] as const;

/** The GitHub trigger kinds this format knows. Mirrors `GithubTriggerKind`. Other sources do not travel in a pack yet. */
export const PACK_TRIGGER_KINDS = ['ci_failed', 'issue_assigned', 'review_requested'] as const;

/** The custom connector kinds, the only connectors a pack carries as items. */
export const PACK_CUSTOM_CONNECTOR_KINDS = ['http-mcp', 'stdio-mcp'] as const;

// Compile-time checks that the lists above stay in step with the domain types.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _policies: Same<(typeof PACK_APPROVAL_POLICIES)[number], ApprovalPolicy> = true;
const _triggers: Same<(typeof PACK_TRIGGER_KINDS)[number], GithubTriggerKind> = true;
void _policies;
void _triggers;

const itemIdSchema = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/, 'is not an item id');
const kindKeySchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'is not a connector kind');
const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a skill slug');
const toolNameSchema = z.string().min(1).max(200);
const personSchema = z.string().max(120).nullable();

const approvalPolicySchema = z.enum(PACK_APPROVAL_POLICIES);

const modelPolicySchema = z.object({
  primary: z.string().max(200),
  light: z.string().max(200),
  heavy: z.string().max(200).optional(),
});

/**
 * A bot, as it travels.
 *
 * `approvalPolicy` is a MINIMUM on the receiving machine, never a grant: see
 * `planCreate` and `planUpdate`. `worksOnRepo` says the bot had a repository
 * where it came from, so the Readiness list can say "pick yours" -- the
 * repository itself never travels.
 */
export const packBotSchema = z.object({
  name: z.string().trim().min(1).max(80),
  avatar: z
    .string()
    .nullable()
    .refine((v) => avatarProblem(v) === null, { message: 'is not a picture the app can show' }),
  role: z.string().max(500),
  systemPrompt: z.string().max(100_000),
  modelPolicy: modelPolicySchema,
  approvalPolicy: approvalPolicySchema,
  /** USD a month. 0 means no cap, as on `Bot.budgetUsd`. */
  budgetUsd: z.number().finite().min(0).max(1_000_000),
  /** Catalogue connector kinds: `github`, `linear`. Never ids. */
  connectorKinds: z.array(kindKeySchema).max(50),
  /** Item ids of this pack's custom connectors the bot uses. */
  customConnectors: z.array(itemIdSchema).max(50),
  /** Skill slugs. Never ids. */
  skillSlugs: z.array(slugSchema).max(100),
  worksOnRepo: z.boolean(),
});

/** A skill: the SKILL.md body and its metadata. `skillVersion` is the skill's own version string. */
export const packSkillSchema = z.object({
  slug: slugSchema,
  title: z.string().max(200),
  description: z.string().max(2_000),
  body: z.string().max(200_000),
  skillVersion: z.string().max(40),
  author: z.string().max(200),
  license: z.string().max(200),
  category: z.string().max(80),
  tags: z.array(z.string().max(60)).max(30),
});

/** A starting point for new bots, in the shape of a built-in `BotTemplate`. Shared whole. */
export const packTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().max(500),
  blurb: z.string().max(500),
  systemPrompt: z.string().max(100_000),
  approvalPolicy: approvalPolicySchema,
  connectorKinds: z.array(kindKeySchema).max(50),
  skillSlugs: z.array(slugSchema).max(100),
});

/** The workspace's knowledge page. At most one per pack. */
export const packKnowledgeSchema = z.object({
  markdown: z.string().max(400_000),
});

/**
 * A routine. `bot` is the item id of a bot in the same pack (or, over sync, in
 * the same shared workspace). `enabled` says what the sender has; the receiver
 * always starts with it off.
 */
export const packRoutineSchema = z.object({
  bot: itemIdSchema,
  name: z.string().trim().min(1).max(120),
  instructionMd: z.string().trim().min(1).max(50_000),
  scheduleCron: z.string().max(120).nullable(),
  /** Empty means no restriction, as on `Routine.toolAllowlist`. */
  toolAllowlist: z.array(toolNameSchema).max(200),
  enabled: z.boolean(),
});

/** A trigger. Its signing secret never travels: the receiver mints its own. */
export const packTriggerSchema = z.object({
  bot: itemIdSchema,
  name: z.string().trim().min(1).max(120),
  triggerKind: z.enum(PACK_TRIGGER_KINDS),
  instructionMd: z.string().max(50_000),
  /** Empty means NOTHING beyond reads, as on `Trigger.toolAllowlist`. */
  toolAllowlist: z.array(toolNameSchema).max(200),
  /** `owner/name`, or null for any repository. */
  repoFilter: z.string().max(200).nullable(),
  actorLogin: z.string().max(100).nullable(),
  enabled: z.boolean(),
});

/**
 * A custom connector: a program or an address someone typed. Carried so the
 * receiver can review it and add it themselves; never installed automatically,
 * and never with a header or token.
 */
export const packConnectorSchema = z
  .object({
    connectorKind: z.enum(PACK_CUSTOM_CONNECTOR_KINDS),
    label: z.string().trim().min(1).max(80),
    url: z.string().url().max(2_000).optional(),
    command: z.string().min(1).max(500).optional(),
    args: z.string().max(2_000).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.connectorKind === 'http-mcp' && !c.url) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'An HTTP connector needs its address.' });
    }
    if (c.connectorKind === 'stdio-mcp' && !c.command) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A command connector needs its command.' });
    }
  });

/**
 * What every item carries, whatever its kind.
 *
 * `id` is stable for the life of the item, across machines. `version` goes up
 * by one on every change, and an importer that already has this id at this
 * version (or later) does nothing, which is what makes importing the same file
 * twice safe. `deleted` is a soft delete: it carries the last data so the
 * receiver can say what was deleted, and it arrives as a choice.
 */
const meta = {
  id: itemIdSchema,
  version: z.number().int().min(1).max(1_000_000_000),
  editedBy: personSchema,
  editedAt: z.string().datetime({ offset: true }),
  deleted: z.boolean().optional(),
};

export const packItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bot'), ...meta, data: packBotSchema }),
  z.object({ kind: z.literal('skill'), ...meta, data: packSkillSchema }),
  z.object({ kind: z.literal('template'), ...meta, data: packTemplateSchema }),
  z.object({ kind: z.literal('knowledge'), ...meta, data: packKnowledgeSchema }),
  z.object({ kind: z.literal('routine'), ...meta, data: packRoutineSchema }),
  z.object({ kind: z.literal('trigger'), ...meta, data: packTriggerSchema }),
  z.object({ kind: z.literal('connector'), ...meta, data: packConnectorSchema }),
]);

export const packSchema = z
  .object({
    lobstackPack: z.literal(PACK_FORMAT),
    /** The workspace it came from. Shown in the preview; never used to match anything. */
    name: z.string().max(80),
    exportedAt: z.string().datetime({ offset: true }),
    exportedBy: personSchema,
    /** The app version that wrote it, for a person reading the file. */
    app: z.string().max(40).optional(),
    items: z.array(packItemSchema).max(PACK_MAX_ITEMS),
  })
  .superRefine((pack, ctx) => {
    const ids = new Set<string>();
    const bots = new Set<string>();
    const connectors = new Set<string>();
    let knowledge = 0;
    for (const item of pack.items) {
      if (ids.has(item.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `The item ${item.id} appears twice.` });
      }
      ids.add(item.id);
      if (item.kind === 'bot') bots.add(item.id);
      if (item.kind === 'connector') connectors.add(item.id);
      if (item.kind === 'knowledge') knowledge += 1;
    }
    if (knowledge > 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A file can carry one knowledge page.' });
    }
    // A file is read on its own, so every reference in it has to land in it.
    for (const item of pack.items) {
      if ((item.kind === 'routine' || item.kind === 'trigger') && !bots.has(item.data.bot)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `“${item.data.name}” belongs to an agent that is not in this file.`,
        });
      }
      if (item.kind === 'bot') {
        for (const ref of item.data.customConnectors) {
          if (!connectors.has(ref)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `${item.data.name} uses a connector that is not in this file.`,
            });
          }
        }
      }
    }
  });

export type Pack = z.infer<typeof packSchema>;
export type PackItem = z.infer<typeof packItemSchema>;
export type PackBot = z.infer<typeof packBotSchema>;
export type PackSkill = z.infer<typeof packSkillSchema>;
export type PackTemplate = z.infer<typeof packTemplateSchema>;
export type PackKnowledge = z.infer<typeof packKnowledgeSchema>;
export type PackRoutine = z.infer<typeof packRoutineSchema>;
export type PackTrigger = z.infer<typeof packTriggerSchema>;
export type PackConnector = z.infer<typeof packConnectorSchema>;
/** One item of one kind: `PackItemOf<'bot'>`. */
export type PackItemOf<K extends PackItemKind> = Extract<PackItem, { kind: K }>;
export type PackData<K extends PackItemKind> = PackItemOf<K>['data'];

export type PackParse = { ok: true; pack: Pack } | { ok: false; problem: string };

/**
 * Read a file's text into a pack, or say in one sentence why not.
 *
 * The sentences are for the person who picked the file, so they name what is
 * wrong with the FILE rather than which schema path failed.
 */
export function parsePack(text: string): PackParse {
  if (text.length > PACK_MAX_BYTES) {
    return {
      ok: false,
      problem: `That file is ${Math.round(text.length / 1024 / 1024)} MB. The most an agents file can be is ${PACK_MAX_BYTES / 1024 / 1024} MB.`,
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, problem: 'That is not an agents file. It could not be read as one.' };
  }
  if (!raw || typeof raw !== 'object' || !('lobstackPack' in raw)) {
    return { ok: false, problem: 'That is not an agents file. It was not exported from the Lobstack app.' };
  }
  const format = (raw as { lobstackPack: unknown }).lobstackPack;
  if (typeof format === 'number' && format > PACK_FORMAT) {
    return {
      ok: false,
      problem: 'That file was made by a newer version of the app. Update this one, then try again.',
    };
  }
  const parsed = packSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` (at ${issue.path.join('.')})` : '';
    const message = issue?.message ?? 'Something in it is not right.';
    return { ok: false, problem: `That file could not be used: ${message}${where}` };
  }
  return { ok: true, pack: parsed.data };
}

/** The file as it is written: stable key order is the schema's, two-space indent. */
export function serialisePack(pack: Pack): string {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

/** A file name for a pack, from the workspace's name. */
export function packFileName(workspaceName: string): string {
  const base = workspaceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'agents'}${PACK_FILE_SUFFIX}`;
}

/** What a person would call this item. */
export function packItemName(item: PackItem): string {
  switch (item.kind) {
    case 'bot':
    case 'template':
    case 'routine':
    case 'trigger':
      return item.data.name;
    case 'skill':
      return item.data.title || item.data.slug;
    case 'knowledge':
      return 'Knowledge page';
    case 'connector':
      return item.data.label;
  }
}

/* ------------------------------------------------------------------ */
/* The guard: which way is looser                                      */
/* ------------------------------------------------------------------ */

export type Strictness = 'same' | 'tighter' | 'looser';

/** The policies in words, as the app shows them. The UI's picker reads these too. */
export const APPROVAL_POLICY_LABELS: Record<ApprovalPolicy, string> = {
  ask_always: 'Ask about everything',
  ask_on_write: 'Ask before it changes anything',
  auto: 'Never ask',
};

/**
 * The calls a policy is tried against, to find out what it stops.
 *
 * Every kind of call, read-only and not, with a person there and without. Money
 * is left out on purpose: `applyApprovalPolicy` asks about it under every
 * policy, so it cannot tell two policies apart.
 */
function probeAsks(): Array<{ ask: PermissionAsk; unattended: boolean }> {
  const kinds: ApprovalKind[] = ['read', 'write', 'shell', 'mcp', 'url', 'artifact', 'custom_tool', 'other'];
  const out: Array<{ ask: PermissionAsk; unattended: boolean }> = [];
  for (const kind of kinds) {
    for (const readOnly of [true, false]) {
      for (const unattended of [false, true]) {
        out.push({
          unattended,
          ask: {
            requestId: `probe-${kind}-${readOnly}-${unattended}`,
            kind,
            intention: '',
            target: `probe/${kind}`,
            detail: '',
            readOnly,
            canRememberForSession: false,
            server: kind === 'mcp' ? 'probe' : null,
            args: null,
          },
        });
      }
    }
  }
  return out;
}

let stopsCache: Map<string, Set<string>> | null = null;

/**
 * The set of probe calls a policy stops for a person (asks or refuses).
 *
 * DERIVED, NOT DECLARED. The ordering of approval policies is whatever
 * `applyApprovalPolicy` does with them, so it is computed from that function
 * rather than written down beside it: a policy added or changed there changes
 * the ordering here without anybody remembering to.
 */
function stopsFor(policy: string): Set<string> | null {
  if (!(PACK_APPROVAL_POLICIES as readonly string[]).includes(policy)) return null;
  if (!stopsCache) {
    stopsCache = new Map();
    const probes = probeAsks();
    for (const p of PACK_APPROVAL_POLICIES) {
      const stopped = new Set<string>();
      for (const { ask, unattended } of probes) {
        const outcome = applyApprovalPolicy(p, ask, new Set(), { unattended });
        if (outcome.action !== 'auto_approve') stopped.add(ask.requestId);
      }
      stopsCache.set(p, stopped);
    }
  }
  return stopsCache.get(policy) ?? null;
}

function isStrictSuperset(a: Set<string>, b: Set<string>): boolean {
  if (a.size <= b.size) return false;
  for (const x of b) if (!a.has(x)) return false;
  return true;
}

/**
 * Is `incoming` tighter or looser than `local`?
 *
 * Tighter means it stops, for a person, every call `local` stops and more.
 * Anything not clearly tighter counts as looser: a value this build does not
 * know, a value that stops different calls, a value that stops the same calls
 * under another name.
 */
export function compareApproval(local: string, incoming: string): Strictness {
  if (local === incoming && stopsFor(local)) return 'same';
  const l = stopsFor(local);
  const i = stopsFor(incoming);
  if (!i) return 'looser';
  // An unknown local value: only the tightest policy there is is safe to take.
  if (!l) {
    const tightest = PACK_APPROVAL_POLICIES.every((p) => {
      const s = stopsFor(p)!;
      return [...s].every((x) => i.has(x));
    });
    return tightest ? 'tighter' : 'looser';
  }
  return isStrictSuperset(i, l) ? 'tighter' : 'looser';
}

/** The policies from the one that stops the most to the one that stops the least. */
export function approvalPoliciesTightestFirst(): ApprovalPolicy[] {
  return [...PACK_APPROVAL_POLICIES].sort((a, b) => (stopsFor(b)?.size ?? 0) - (stopsFor(a)?.size ?? 0));
}

/** The tighter of two policies. Used so a new bot never asks less than this app's default. */
export function tighterApproval(a: ApprovalPolicy, b: ApprovalPolicy): ApprovalPolicy {
  return compareApproval(a, b) === 'tighter' ? b : a;
}

/** Budget, in USD a month, where 0 means no cap and is therefore the loosest. */
export function compareBudget(local: number, incoming: number): Strictness {
  if (!Number.isFinite(incoming) || incoming < 0) return 'looser';
  if (local === incoming) return 'same';
  if (incoming === 0) return 'looser';
  if (local === 0 || !Number.isFinite(local) || local < 0) return 'tighter';
  return incoming < local ? 'tighter' : 'looser';
}

/**
 * A tool allowlist.
 *
 * What an EMPTY list means differs, and getting it backwards would turn
 * "tighter" into "anything": on a routine, empty means no restriction; on a
 * trigger, empty means nothing beyond reads. So the caller says which.
 */
export function compareAllowlist(
  local: readonly string[],
  incoming: readonly string[],
  emptyMeans: 'anything' | 'nothing',
): Strictness {
  const l = new Set(local);
  const i = new Set(incoming);
  if (l.size === i.size && [...l].every((x) => i.has(x))) return 'same';
  if (emptyMeans === 'anything') {
    if (i.size === 0) return 'looser';
    if (l.size === 0) return 'tighter';
  }
  // A subset is tighter; anything else adds at least one tool.
  return [...i].every((x) => l.has(x)) ? 'tighter' : 'looser';
}

/** A set that grants access (connector kinds): any addition is looser. */
export function compareGrants(local: readonly string[], incoming: readonly string[]): Strictness {
  return compareAllowlist(local, incoming, 'nothing');
}

/** On or off. Turning something on is looser. */
export function compareEnabled(local: boolean, incoming: boolean): Strictness {
  if (local === incoming) return 'same';
  return incoming ? 'looser' : 'tighter';
}

/** A trigger's repository: null fires for any repository, and a different one is not clearly tighter. */
export function compareRepoFilter(local: string | null, incoming: string | null): Strictness {
  if (local === incoming) return 'same';
  if (local === null) return 'tighter';
  return 'looser';
}

/* ------------------------------------------------------------------ */
/* The guard: what applies now and what is a suggestion                */
/* ------------------------------------------------------------------ */

/** A field a suggestion can be about. `delete` and `add` are about the whole item. */
export type SuggestionField =
  | 'approvalPolicy'
  | 'budgetUsd'
  | 'connectorKinds'
  | 'customConnectors'
  | 'toolAllowlist'
  | 'enabled'
  | 'repoFilter'
  | 'triggerKind'
  | 'config'
  | 'delete'
  | 'add'
  | 'replace';

/**
 * A change that did not apply, put to the person.
 *
 * "Maaz set Coder to Never ask. [Apply here] [Keep asking]". `patch` is what
 * pressing Apply writes; ignoring it changes nothing. The id is stable for one
 * item at one version, so answering the same suggestion twice is harmless.
 */
export interface PackSuggestion {
  id: string;
  itemId: string;
  itemKind: PackItemKind;
  itemName: string;
  version: number;
  field: SuggestionField;
  from: unknown;
  to: unknown;
  patch: Record<string, unknown>;
  message: string;
  applyLabel: string;
  keepLabel: string;
}

export interface UpdatePlan {
  itemId: string;
  kind: PackItemKind;
  /** Nothing differs. */
  unchanged: boolean;
  /** Fields of `data` to write now. Empty when nothing applies. */
  apply: Record<string, unknown>;
  suggestions: PackSuggestion[];
}

/** Who a suggestion names. */
export function editorName(item: Pick<PackItem, 'editedBy'>): string {
  return item.editedBy?.trim() || 'A teammate';
}

function suggestionId(item: PackItem, field: SuggestionField): string {
  return `${item.id}@${item.version}:${field}`;
}

function usd(n: number): string {
  return `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function suggest(
  item: PackItem,
  field: SuggestionField,
  from: unknown,
  to: unknown,
  message: string,
  applyLabel = 'Apply here',
  keepLabel = 'Keep mine',
): PackSuggestion {
  return {
    id: suggestionId(item, field),
    itemId: item.id,
    itemKind: item.kind,
    itemName: packItemName(item),
    version: item.version,
    field,
    from,
    to,
    patch: field === 'delete' || field === 'add' || field === 'replace' ? {} : { [field]: to },
    message,
    applyLabel,
    keepLabel,
  };
}

/** Why a guarded field did not apply, in words. */
function guardedMessage(item: PackItem, field: SuggestionField, from: unknown, to: unknown): PackSuggestion {
  const who = editorName(item);
  const name = packItemName(item);
  switch (field) {
    case 'approvalPolicy': {
      const label = APPROVAL_POLICY_LABELS[to as ApprovalPolicy] ?? String(to);
      return suggest(item, field, from, to, `${who} set ${name} to ${label}.`, 'Apply here', 'Keep asking');
    }
    case 'budgetUsd':
      return suggest(
        item,
        field,
        from,
        to,
        to === 0
          ? `${who} took the budget cap off ${name}.`
          : `${who} raised ${name}’s budget to ${usd(to as number)} a month.`,
      );
    case 'connectorKinds':
    case 'customConnectors': {
      const added = (to as string[]).filter((k) => !(from as string[]).includes(k));
      return suggest(
        item,
        field,
        from,
        to,
        added.length > 0
          ? `${who} gave ${name} ${plural(added.length, 'more connector', 'more connectors')}: ${added.join(', ')}.`
          : `${who} changed which connectors ${name} uses.`,
      );
    }
    case 'toolAllowlist': {
      const toList = to as string[];
      const added = toList.filter((t) => !(from as string[]).includes(t));
      const message =
        toList.length === 0 && item.kind === 'routine'
          ? `${who} let ${name} use any tool.`
          : added.length > 0
            ? `${who} let ${name} use ${plural(added.length, 'more tool', 'more tools')}: ${added.join(', ')}.`
            : `${who} changed which tools ${name} may use.`;
      return suggest(item, field, from, to, message);
    }
    case 'enabled':
      return suggest(item, field, from, to, `${who} turned ${name} on.`, 'Turn on here', 'Leave it off');
    case 'repoFilter':
      return suggest(
        item,
        field,
        from,
        to,
        to === null
          ? `${who} set ${name} to fire for any repository.`
          : `${who} moved ${name} to ${String(to)}.`,
      );
    case 'triggerKind':
      return suggest(item, field, from, to, `${who} changed what wakes ${name}.`);
    case 'config':
      return suggest(item, field, from, to, `${who} changed what ${name} runs or where it connects.`, 'Review', 'Keep mine');
    case 'delete':
    case 'add':
    case 'replace':
      return suggest(item, field, from, to, `${who} changed ${name}.`);
  }
}

type Comparator = (local: never, incoming: never) => Strictness;

/**
 * The fields a teammate may only tighten, per kind, and how to tell.
 *
 * Every other field of `data` is content -- a name, a prompt, a schedule -- and
 * applies when it changes.
 */
const GUARDED: { [K in PackItemKind]: Partial<Record<keyof PackData<K> & SuggestionField, Comparator>> } = {
  bot: {
    approvalPolicy: compareApproval as Comparator,
    budgetUsd: compareBudget as Comparator,
    connectorKinds: compareGrants as Comparator,
    customConnectors: compareGrants as Comparator,
  },
  routine: {
    toolAllowlist: ((l: string[], i: string[]) => compareAllowlist(l, i, 'anything')) as Comparator,
    enabled: compareEnabled as Comparator,
  },
  trigger: {
    toolAllowlist: ((l: string[], i: string[]) => compareAllowlist(l, i, 'nothing')) as Comparator,
    enabled: compareEnabled as Comparator,
    repoFilter: compareRepoFilter as Comparator,
    triggerKind: ((l: string, i: string) => (l === i ? 'same' : 'looser')) as Comparator,
  },
  skill: {},
  template: {},
  knowledge: {},
  connector: {},
};

/** Deep equality, ignoring key order and absent fields. List order counts; the comparators decide where it does not. */
function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

/** Custom connector fields that decide what runs or where it connects. */
const CONNECTOR_CONFIG_FIELDS = ['connectorKind', 'url', 'command', 'args'] as const;

/**
 * An incoming version of an item this machine already has: what applies now,
 * and what becomes a suggestion.
 *
 *   - content (names, prompts, schedules, skill text) applies;
 *   - a guarded field that gets tighter applies;
 *   - a guarded field that gets looser, or changes in a way that is not clearly
 *     tighter, is a suggestion, and the local value stays;
 *   - a custom connector's command or address is a suggestion to review;
 *   - a delete is a suggestion, and nothing is removed.
 *
 * `local` is this machine's item in pack form, as `packFromWorkspace` would
 * write it now.
 */
export function planUpdate(local: PackItem, incoming: PackItem): UpdatePlan {
  if (local.kind !== incoming.kind) {
    throw new Error(`planUpdate: ${local.kind} and ${incoming.kind} are different kinds of item`);
  }
  const base: UpdatePlan = { itemId: incoming.id, kind: incoming.kind, unchanged: false, apply: {}, suggestions: [] };

  if (incoming.deleted) {
    const who = editorName(incoming);
    const name = packItemName(incoming);
    base.suggestions.push(
      suggest(incoming, 'delete', false, true, `${who} deleted ${name}.`, 'Delete here', 'Keep it'),
    );
    return base;
  }

  const l = local.data as Record<string, unknown>;
  const i = incoming.data as Record<string, unknown>;
  const guarded = GUARDED[incoming.kind] as Record<string, Comparator>;
  const keys = new Set([...Object.keys(l), ...Object.keys(i)]);

  if (incoming.kind === 'connector') {
    const changed = CONNECTOR_CONFIG_FIELDS.filter((k) => !sameValue(l[k], i[k]));
    if (changed.length > 0) {
      const from = Object.fromEntries(CONNECTOR_CONFIG_FIELDS.map((k) => [k, l[k]]));
      const to = Object.fromEntries(CONNECTOR_CONFIG_FIELDS.map((k) => [k, i[k]]));
      const s = guardedMessage(incoming, 'config', from, to);
      s.patch = to;
      base.suggestions.push(s);
    }
    for (const k of CONNECTOR_CONFIG_FIELDS) keys.delete(k);
  }

  for (const key of keys) {
    if (sameValue(l[key], i[key])) continue;
    const compare = guarded[key];
    if (!compare) {
      base.apply[key] = i[key];
      continue;
    }
    const verdict = (compare as (a: unknown, b: unknown) => Strictness)(l[key], i[key]);
    if (verdict === 'same') continue;
    if (verdict === 'tighter') base.apply[key] = i[key];
    else base.suggestions.push(guardedMessage(incoming, key as SuggestionField, l[key], i[key]));
  }

  base.unchanged = Object.keys(base.apply).length === 0 && base.suggestions.length === 0;
  return base;
}

export interface CreatePlan {
  itemId: string;
  kind: PackItemKind;
  /** The data to create the item with, after the guard. */
  data: Record<string, unknown>;
  suggestions: PackSuggestion[];
}

/** What a bot this app creates asks about unless someone chooses otherwise. */
export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = 'ask_on_write';

/**
 * An item this machine does not have yet.
 *
 * The same rule, from the other side: a bot a teammate set to Never ask is
 * created asking before it changes anything -- no looser than a bot you make
 * yourself -- with a suggestion to match theirs. Routines and triggers arrive
 * switched off, so a schedule does not fire twice from two laptops; turning one
 * on here is the person's call, which Readiness points at. A custom connector
 * is never created: it is a suggestion to review and add.
 */
export function planCreate(incoming: PackItem): CreatePlan {
  const data = { ...(incoming.data as Record<string, unknown>) };
  const suggestions: PackSuggestion[] = [];

  if (incoming.kind === 'bot') {
    const wanted = incoming.data.approvalPolicy;
    const floor = tighterApproval(wanted, DEFAULT_APPROVAL_POLICY);
    if (floor !== wanted) {
      data.approvalPolicy = floor;
      suggestions.push(guardedMessage(incoming, 'approvalPolicy', floor, wanted));
    }
  }
  if (incoming.kind === 'routine' || incoming.kind === 'trigger') {
    data.enabled = false;
  }
  if (incoming.kind === 'connector') {
    const c = incoming.data;
    const where = c.connectorKind === 'http-mcp' ? c.url : [c.command, c.args].filter(Boolean).join(' ');
    suggestions.push(
      suggest(
        incoming,
        'add',
        null,
        where,
        `${editorName(incoming)} uses a custom connector, ${c.label}: ${where}. Check it before you add it.`,
        'Add it',
        'Not now',
      ),
    );
  }
  return { itemId: incoming.id, kind: incoming.kind, data, suggestions };
}

/**
 * An incoming item that matches one this machine made on its own -- a skill
 * with the same slug, a knowledge page already written -- and says something
 * different.
 *
 * Neither is the shared one yet, so neither wins by default: identical content
 * links up silently (the caller checks), and different content is a choice.
 */
export function planReplace(incoming: PackItem): PackSuggestion {
  const s = suggest(
    incoming,
    'replace',
    null,
    null,
    incoming.kind === 'knowledge'
      ? `${editorName(incoming)}’s knowledge page is different from the one here.`
      : `${packItemName(incoming)} is already here, and ${editorName(incoming)}’s is different.`,
    'Use theirs',
    'Keep mine',
  );
  s.patch = { ...(incoming.data as Record<string, unknown>) };
  return s;
}

/** Whether two items say the same thing, ignoring list order and absent fields. */
export function samePackData(a: PackItem['data'], b: PackItem['data']): boolean {
  return sameValue(a, b);
}

/* ------------------------------------------------------------------ */
/* What an import did                                                  */
/* ------------------------------------------------------------------ */

/**
 * What happens to one item.
 *
 * - `add`: a new row here.
 * - `update`: a row here changes (at least one field applies now).
 * - `unchanged`: this machine already has this version, or nothing differs.
 * - `choice`: nothing applies now; the item's suggestions are the whole story.
 * - `skipped`: it cannot be used here; `detail` says why.
 */
export type PackEntryAction = 'add' | 'update' | 'unchanged' | 'choice' | 'skipped';

export interface PackEntry {
  itemId: string;
  kind: PackItemKind;
  name: string;
  action: PackEntryAction;
  detail: string | null;
}

/** What an import did or, on a preview, would do. The wire shape of `pack.preview` and `pack.import`. */
export interface PackImportSummary {
  source: { name: string; exportedBy: string | null; exportedAt: string };
  entries: PackEntry[];
  /** Every suggestion, applied or not. `accepted` says which were. */
  suggestions: PackSuggestion[];
  accepted: string[];
  /** "3 bots need GitHub: connect yours". */
  needs: PackNeed[];
  /** Skills a bot names that nobody has: not in the file, not here, not in the library. */
  missingSkills: string[];
  /** Skills that come from this app's library because a bot names them. */
  fromLibrary: string[];
  /** Bots that worked on a repository where they came from: "pick yours". */
  repoBots: string[];
  /** Routines and triggers that arrive, or stay, switched off here. */
  switchedOff: string[];
}

/* ------------------------------------------------------------------ */
/* What needs connecting                                               */
/* ------------------------------------------------------------------ */

export interface PackNeed {
  /** A connector kind, or a custom connector's item id. */
  key: string;
  label: string;
  bots: string[];
  /** "3 bots need GitHub: connect yours". */
  line: string;
}

/**
 * Which connectors the bots in a pack use that this workspace does not have.
 *
 * The Readiness lines the spec asks for: "3 bots need GitHub: connect yours".
 */
export function packNeeds(
  items: readonly PackItem[],
  haveKinds: ReadonlySet<string>,
  labelFor: (kind: string) => string,
): PackNeed[] {
  const byKind = new Map<string, string[]>();
  for (const item of items) {
    if (item.kind !== 'bot' || item.deleted) continue;
    for (const kind of new Set(item.data.connectorKinds)) {
      if (haveKinds.has(kind)) continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), item.data.name]);
    }
  }
  return [...byKind.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([kind, bots]) => {
      const label = labelFor(kind);
      const who = bots.length === 1 ? `${bots[0]} needs` : `${bots.length} agents need`;
      return { key: kind, label, bots, line: `${who} ${label}: connect yours` };
    });
}
