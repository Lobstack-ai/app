/**
 * A workspace to a pack, and a pack into a workspace.
 *
 * The format and the rule it is built around live in core (`core/packs.ts`).
 * This is the half that touches a database: turning bots, skills and routines
 * into items with stable ids, and applying items to this machine's own rows,
 * mapping connector kinds to this workspace's connectors and skill slugs to its
 * skills.
 *
 * WHERE THE IDS LIVE
 *
 * An item keeps its id across machines, and a local row has only a local id, so
 * something has to remember which is which: `shared-items.json` in the
 * workspace's own folder. One small file, beside the database, rather than a
 * migration: it is the same kind of state as the vault file next to it, it is
 * read and written whole, and a workspace deleted with `rm` takes it along.
 * Each link records the item's version and a hash of what this machine last
 * wrote or read, so an export knows when to bump the version and an import
 * knows when it already has this one.
 *
 * ONE PATH FOR PREVIEW AND IMPORT
 *
 * `applyPack` with `dryRun` runs every step inside a transaction and rolls it
 * back, so the preview a person reads is what pressing Add will do, computed by
 * the same code. Nothing outside SQLite is touched until the end: the links
 * file and trigger secrets are written only when the transaction commits.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  PACK_CUSTOM_CONNECTOR_KINDS,
  PACK_FORMAT,
  newId,
  nowIso,
  packItemSchema,
  packNeeds,
  planCreate,
  planReplace,
  planUpdate,
  samePackData,
  triggerEntry,
  type Bot,
  type Connector,
  type Id,
  type Pack,
  type PackItem,
  type PackItemKind,
  type PackEntryAction,
  type PackImportSummary,
  legacyModelPolicy,
  type PackItemOf,
  type PackSuggestion,
  type Routine,
  type Skill,
  type Trigger,
  type GithubTriggerKind,
} from '@harness/core';
import type { Store } from '@harness/store';
import { mintTriggerSecret } from './events.js';
import type { SharedSyncState } from './sync/state.js';
import { assertValidCron, nextRunAt } from './routines.js';
import { installStarterSkill } from './seed.js';
import { rememberSecretForRedaction, type SecretVault } from './vault.js';

/* ------------------------------------------------------------------ */
/* Links: item id <-> local row                                        */
/* ------------------------------------------------------------------ */

export interface PackLink {
  itemId: string;
  kind: PackItemKind;
  /** The local row, or null when it was deleted here. `workspace` for the knowledge page. */
  localId: string | null;
  version: number;
  /** SHA-256 of the item's data as this machine last wrote or read it. */
  hash: string;
  editedBy: string | null;
  editedAt: string;
}

export interface PackLinkState {
  links: PackLink[];
  /** Templates have no table; the ones that arrived are kept here, whole. */
  templates: Array<PackItemOf<'template'>>;
  /**
   * Where this workspace is shared on lobstack.ai, and what the last sync saw
   * (`sync/engine.ts`). Absent for a workspace that lives on this computer
   * only. Carried through every load and save untouched, so an import never
   * drops it.
   */
  sync?: SharedSyncState;
}

export interface PackLinkStore {
  load(): PackLinkState;
  save(state: PackLinkState): void;
}

interface LinkFile {
  lobstackLinks: 1;
  links: PackLink[];
  templates: unknown[];
  sync?: SharedSyncState;
}

/** The links for one workspace, in `<dir>/shared-items.json`. */
export function fileLinkStore(file: string): PackLinkStore {
  return {
    load() {
      if (!existsSync(file)) return { links: [], templates: [] };
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LinkFile>;
        const links = Array.isArray(raw.links) ? raw.links.filter(isLink) : [];
        const templates = (Array.isArray(raw.templates) ? raw.templates : [])
          .map((t) => packItemSchema.safeParse(t))
          .flatMap((r) => (r.success && r.data.kind === 'template' ? [r.data] : []));
        const sync = isSyncState(raw.sync) ? raw.sync : undefined;
        return sync ? { links, templates, sync } : { links, templates };
      } catch {
        // A damaged file loses the links, not the workspace: the next export
        // mints new ids, and the next import matches skills by slug again.
        return { links: [], templates: [] };
      }
    },
    save(state) {
      const body: LinkFile = {
        lobstackLinks: 1,
        links: state.links,
        templates: state.templates,
        ...(state.sync ? { sync: state.sync } : {}),
      };
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}

/** For tests and for a daemon with no workspace folder. */
export function memoryLinkStore(initial?: PackLinkState): PackLinkStore {
  let state: PackLinkState = initial ?? { links: [], templates: [] };
  return {
    load: () => structuredClone(state),
    save: (next) => {
      state = structuredClone(next);
    },
  };
}

function isSyncState(v: unknown): v is SharedSyncState {
  const s = v as SharedSyncState;
  return Boolean(s) && typeof s.sharedId === 'string' && typeof s.cursor === 'string' && typeof s.server === 'object';
}

function isLink(v: unknown): v is PackLink {
  const l = v as PackLink;
  return Boolean(l) && typeof l.itemId === 'string' && typeof l.kind === 'string' && typeof l.version === 'number';
}

export function hashData(data: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(data))).digest('hex');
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

class Links {
  constructor(readonly state: PackLinkState) {}

  byItem(itemId: string): PackLink | undefined {
    return this.state.links.find((l) => l.itemId === itemId);
  }

  byLocal(kind: PackItemKind, localId: string): PackLink | undefined {
    return this.state.links.find((l) => l.kind === kind && l.localId === localId);
  }

  put(link: PackLink): void {
    const i = this.state.links.findIndex((l) => l.itemId === link.itemId);
    if (i >= 0) this.state.links[i] = link;
    else this.state.links.push(link);
  }
}

/* ------------------------------------------------------------------ */
/* Local rows as pack data                                             */
/* ------------------------------------------------------------------ */

const CUSTOM_KINDS: ReadonlySet<string> = new Set(PACK_CUSTOM_CONNECTOR_KINDS);

function storedConfig(json: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function connectorData(c: Connector): PackItemOf<'connector'>['data'] {
  const config = storedConfig(c.configJson);
  const kind = c.kind as 'http-mcp' | 'stdio-mcp';
  // Only the non-secret settings the catalogue declares. The Authorization
  // header is a secret field and lives in the vault, so it cannot be here.
  return kind === 'http-mcp'
    ? { connectorKind: kind, label: c.label, url: str(config.url) }
    : { connectorKind: kind, label: c.label, command: str(config.command), args: str(config.args) };
}

interface LocalIndex {
  connectors: Map<Id, Connector>;
  skills: Map<Id, Skill>;
  links: Links;
}

function botData(bot: Bot, ix: LocalIndex): PackItemOf<'bot'>['data'] {
  const connectorKinds: string[] = [];
  const customConnectors: string[] = [];
  for (const id of bot.connectorIds) {
    const c = ix.connectors.get(id);
    if (!c) continue;
    if (CUSTOM_KINDS.has(c.kind)) {
      const link = ix.links.byLocal('connector', c.id);
      if (link) customConnectors.push(link.itemId);
    } else if (!connectorKinds.includes(c.kind)) {
      connectorKinds.push(c.kind);
    }
  }
  const skillSlugs = bot.skillIds.flatMap((id) => {
    const s = ix.skills.get(id);
    return s ? [s.slug] : [];
  });
  return {
    name: bot.name,
    avatar: bot.avatar,
    role: bot.role,
    systemPrompt: bot.systemPrompt,
    // The old spelling (an agent program in `primary`), which every Lobstack reads: the store moves it back to `runtime`.
    modelPolicy: legacyModelPolicy(bot),
    approvalPolicy: bot.approvalPolicy,
    budgetUsd: bot.budgetUsd,
    connectorKinds,
    customConnectors,
    skillSlugs,
    worksOnRepo: bot.repoId !== null,
  };
}

function skillData(s: Skill): PackItemOf<'skill'>['data'] {
  return {
    slug: s.slug,
    title: s.title,
    description: s.description,
    body: s.body,
    skillVersion: s.version,
    author: s.author,
    license: s.license,
    category: s.category,
    tags: [...s.tags],
  };
}

function routineData(r: Routine, botItemId: string): PackItemOf<'routine'>['data'] {
  return {
    bot: botItemId,
    name: r.name,
    instructionMd: r.instructionMd,
    scheduleCron: r.scheduleCron,
    toolAllowlist: [...r.toolAllowlist],
    enabled: r.enabled,
  };
}

function triggerData(t: Trigger, botItemId: string): PackItemOf<'trigger'>['data'] {
  return {
    bot: botItemId,
    name: t.name,
    /* Only GitHub triggers travel in a pack (see the export loop), so this is one of the three. */
    triggerKind: t.kind as GithubTriggerKind,
    instructionMd: t.instructionMd,
    toolAllowlist: [...t.toolAllowlist],
    repoFilter: t.repoFilter,
    actorLogin: t.actorLogin,
    enabled: t.enabled,
  };
}

function indexOf(store: Store, links: Links): LocalIndex {
  return {
    connectors: new Map(store.connectors.list().map((c) => [c.id, c] as const)),
    skills: new Map(store.skills.list().map((s) => [s.id, s] as const)),
    links,
  };
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export interface PackDeps {
  store: Store;
  links: PackLinkStore;
  /** Where trigger signing secrets go. Absent in tests; a trigger then has no secret and cannot fire. */
  vault?: SecretVault;
  /** Who is making this change, for `editedBy`. Null when the app does not know. */
  person?: string | null;
  /** This app's version, written into the file for a person reading it. */
  appVersion?: string;
  now?: () => string;
}

export interface PackSelection {
  /** Only these bots, with the skills, routines, triggers and custom connectors they use. */
  botIds?: Id[];
  /** Include the knowledge page. Default: yes for a whole workspace, no for a selection. */
  knowledge?: boolean;
}

/**
 * Write a workspace (or some of its bots) out as a pack.
 *
 * Mints an item id the first time a row leaves, and bumps an item's version
 * when the row changed since it last left or arrived -- so exporting twice
 * without changing anything writes the same file.
 */
export function packFromWorkspace(deps: PackDeps, selection: PackSelection = {}): Pack {
  const { store } = deps;
  const now = deps.now ?? nowIso;
  const state = deps.links.load();
  const links = new Links(state);
  const ix = indexOf(store, links);
  const items: PackItem[] = [];

  const whole = !selection.botIds;
  const wanted = new Set(selection.botIds ?? []);
  const bots = store.bots.list().filter((b) => whole || wanted.has(b.id));
  const botIds = new Set(bots.map((b) => b.id));

  /** The item for one local row: same id, same version unless the data moved. */
  function stamp<K extends PackItemKind>(kind: K, localId: string, data: PackItemOf<K>['data']): PackItemOf<K> {
    const hash = hashData(data);
    const link = links.byLocal(kind, localId);
    const next: PackLink = link
      ? link.hash === hash
        ? link
        : { ...link, version: link.version + 1, hash, editedBy: deps.person ?? null, editedAt: now() }
      : { itemId: newId('shr'), kind, localId, version: 1, hash, editedBy: deps.person ?? null, editedAt: now() };
    links.put(next);
    const item = {
      kind,
      id: next.itemId,
      version: next.version,
      editedBy: next.editedBy,
      editedAt: next.editedAt,
      data,
    } as PackItemOf<K>;
    items.push(item);
    return item;
  }

  // Custom connectors first: a bot names them by item id.
  const usedConnectors = new Set(bots.flatMap((b) => b.connectorIds));
  for (const c of ix.connectors.values()) {
    if (!CUSTOM_KINDS.has(c.kind)) continue;
    if (!whole && !usedConnectors.has(c.id)) continue;
    const data = connectorData(c);
    if (data.connectorKind === 'http-mcp' ? !data.url : !data.command) continue;
    stamp('connector', c.id, data);
  }

  const usedSkills = new Set(bots.flatMap((b) => b.skillIds));
  for (const s of ix.skills.values()) {
    if (!whole && !usedSkills.has(s.id)) continue;
    stamp('skill', s.id, skillData(s));
  }

  const botItems = new Map<Id, string>();
  for (const b of bots) botItems.set(b.id, stamp('bot', b.id, botData(b, ix)).id);

  for (const r of store.routines.list()) {
    const botItem = botItems.get(r.botId);
    if (botItem && botIds.has(r.botId)) stamp('routine', r.id, routineData(r, botItem));
  }
  for (const t of store.triggers.list()) {
    /*
     * The pack format carries the GitHub catalogue and nothing else yet. A
     * folder path, a connector id or a lobstack.ai inbox is about THIS
     * computer and account, and would arrive somewhere it means nothing.
     */
    if (t.source !== 'github' || t.kind === 'custom') continue;
    const botItem = botItems.get(t.botId);
    if (botItem && botIds.has(t.botId)) stamp('trigger', t.id, triggerData(t, botItem));
  }

  const knowledge = store.workspace.get().knowledgeMd;
  if ((selection.knowledge ?? whole) && knowledge.trim()) {
    stamp('knowledge', 'workspace', { markdown: knowledge });
  }

  if (whole) for (const t of state.templates) if (!t.deleted) items.push(t);

  deps.links.save(state);
  return {
    lobstackPack: PACK_FORMAT,
    name: store.workspace.get().name,
    exportedAt: now(),
    exportedBy: deps.person ?? null,
    ...(deps.appVersion ? { app: deps.appVersion } : {}),
    items,
  };
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

/** What `applyPack` did, plus the rows it changed so the caller can tell the window. */
export interface PackImport extends PackImportSummary {
  /** Empty on a dry run. */
  changed: {
    bots: Bot[];
    skills: Skill[];
    routines: Routine[];
    triggers: Trigger[];
    connectors: Connector[];
    knowledge: boolean;
  };
}

/** The part of a `PackImport` that goes over the wire. */
export function importSummary(r: PackImport): PackImportSummary {
  const { changed: _changed, ...summary } = r;
  return summary;
}

export interface ApplyOptions {
  /** Suggestion ids the person said yes to. */
  accept?: readonly string[];
  /** Work it all out and change nothing. */
  dryRun?: boolean;
  /** Words for a connector kind: "GitHub". Defaults to the kind. */
  labelFor?: (kind: string) => string;
}

class Rollback extends Error {}

/** The order items are applied in: what others point at comes first. */
const ORDER: PackItemKind[] = ['connector', 'skill', 'bot', 'routine', 'trigger', 'knowledge', 'template'];

/**
 * Bring a pack into this workspace.
 *
 * Idempotent by item id and version: an item this machine already has at that
 * version (or later) is left alone, so importing the same file twice changes
 * nothing the second time. Every change goes through `planCreate` or
 * `planUpdate`, so nothing in a pack can make a bot here ask less, widen what a
 * routine may use, raise a budget, switch a routine on or install a custom
 * connector unless its suggestion id is in `accept`.
 */
/** A pack or a shared workspace wrote it: history says "imported" (skill versions are local). */
const IMPORTED = { source: 'import' } as const;

export async function applyPack(deps: PackDeps, pack: Pack, opts: ApplyOptions = {}): Promise<PackImport> {
  const { store } = deps;
  const accept = new Set(opts.accept ?? []);
  const labelFor = opts.labelFor ?? ((k: string) => k);
  const state = deps.links.load();
  const links = new Links(state);
  const pendingSecrets: Array<{ ref: string; secret: string }> = [];
  /** True while re-reading a version already here, to apply only accepted answers. */
  let onlyAccepted = false;

  const result: PackImport = {
    source: { name: pack.name, exportedBy: pack.exportedBy, exportedAt: pack.exportedAt },
    entries: [],
    suggestions: [],
    accepted: [],
    needs: [],
    missingSkills: [],
    fromLibrary: [],
    repoBots: [],
    switchedOff: [],
    changed: { bots: [], skills: [], routines: [], triggers: [], connectors: [], knowledge: false },
  };

  const items = [...pack.items].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));

  const run = (): void => {
    for (const item of items) applyItem(item);
    const haveKinds = new Set(store.connectors.list().map((c) => c.kind));
    result.needs = packNeeds(
      pack.items.filter((i) => i.kind === 'bot' && !i.deleted),
      haveKinds,
      labelFor,
    );
    if (opts.dryRun) throw new Rollback();
  };

  try {
    store.tx(run);
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  result.accepted = result.suggestions.filter((s) => accept.has(s.id)).map((s) => s.id);
  if (!opts.dryRun) {
    for (const { ref, secret } of pendingSecrets) {
      await deps.vault?.put(ref, { secret });
      rememberSecretForRedaction(secret);
    }
    deps.links.save(state);
  } else {
    result.changed = { bots: [], skills: [], routines: [], triggers: [], connectors: [], knowledge: false };
  }
  return result;

  /* ---------------- per item ---------------- */

  function entry(item: PackItem, action: PackEntryAction, detail: string | null = null): void {
    result.entries.push({ itemId: item.id, kind: item.kind, name: nameOf(item), action, detail });
  }

  function nameOf(item: PackItem): string {
    return item.kind === 'knowledge'
      ? 'Knowledge page'
      : item.kind === 'skill'
        ? item.data.title || item.data.slug
        : item.kind === 'connector'
          ? item.data.label
          : item.data.name;
  }

  function offer(s: PackSuggestion): boolean {
    result.suggestions.push(s);
    return accept.has(s.id);
  }

  function link(item: PackItem, localId: string | null, data: unknown): void {
    links.put({
      itemId: item.id,
      kind: item.kind,
      localId,
      version: item.version,
      hash: hashData(data),
      editedBy: item.editedBy,
      editedAt: item.editedAt,
    });
  }

  function applyItem(item: PackItem): void {
    const known = links.byItem(item.id);
    if (known && known.kind !== item.kind) {
      entry(item, 'skipped', 'An item with this id is something else here.');
      return;
    }
    // An answer given later -- "Apply here" on a suggestion from an import
    // that already happened -- re-reads this same version and applies only
    // what was accepted. Content is not re-applied over edits made since.
    const answering =
      known !== undefined &&
      known.version === item.version &&
      [...accept].some((id) => id.startsWith(`${item.id}@${item.version}:`));
    if (known && known.version >= item.version && !answering) {
      entry(item, 'unchanged', 'Already here.');
      return;
    }
    onlyAccepted = answering;
    if (known && known.localId === null && item.kind !== 'template') {
      // Deleted here. A newer version does not bring it back on its own.
      entry(item, 'skipped', 'Deleted on this computer.');
      link(item, null, item.data);
      return;
    }

    switch (item.kind) {
      case 'connector':
        return applyConnector(item, known);
      case 'skill':
        return applySkill(item, known);
      case 'bot':
        return applyBot(item, known);
      case 'routine':
        return applyRoutine(item, known);
      case 'trigger':
        return applyTrigger(item, known);
      case 'knowledge':
        return applyKnowledge(item, known);
      case 'template':
        return applyTemplate(item);
    }
  }

  /**
   * Shared tail for an item that already has a row here: plan, offer the
   * suggestions, write what applies plus what was accepted, and record it.
   */
  function update<K extends PackItemKind>(
    item: PackItemOf<K>,
    local: PackItemOf<K>['data'],
    write: (patch: Record<string, unknown>) => void,
    remove: () => void,
    localId: string,
    now: () => PackItemOf<K>['data'],
  ): void {
    const plan = planUpdate({ ...item, data: local, deleted: false } as PackItem, item);
    const patch: Record<string, unknown> = onlyAccepted ? {} : { ...plan.apply };
    let deleted = false;
    for (const s of plan.suggestions) {
      if (!offer(s)) continue;
      if (s.field === 'delete') deleted = true;
      else Object.assign(patch, s.patch);
    }
    if (deleted) {
      remove();
      entry(item, 'update', 'Deleted here.');
      link(item, null, item.data);
      return;
    }
    if (Object.keys(patch).length > 0) write(patch);
    const action: PackEntryAction = plan.unchanged
      ? 'unchanged'
      : Object.keys(patch).length > 0
        ? 'update'
        : 'choice';
    entry(item, action);
    link(item, localId, now());
  }

  function gone(item: PackItem): void {
    // A tombstone for something never here: nothing to delete, nothing to offer.
    entry(item, 'unchanged', 'Deleted, and never here.');
    link(item, null, item.data);
  }

  /* ---------------- connectors ---------------- */

  function applyConnector(item: PackItemOf<'connector'>, known: PackLink | undefined): void {
    const local = known?.localId ? store.connectors.get(known.localId) : undefined;
    if (local) {
      update(
        item,
        connectorData(local),
        (patch) => {
          const next = { ...connectorData(local), ...patch } as PackItemOf<'connector'>['data'];
          const config = { ...storedConfig(local.configJson) };
          for (const key of ['url', 'command', 'args'] as const) {
            if (next[key] === undefined) delete config[key];
            else config[key] = next[key];
          }
          result.changed.connectors.push(store.connectors.update(local.id, { label: next.label, config }));
        },
        () => store.connectors.remove(local.id),
        local.id,
        () => connectorData(store.connectors.require(local.id)),
      );
      return;
    }
    if (item.deleted) return gone(item);

    // Never installed on its own: it is offered, and only an accepted offer adds it.
    const plan = planCreate(item);
    const yes = plan.suggestions.map(offer).some(Boolean);
    if (!yes) {
      entry(item, 'choice', 'A custom connector. Check it before you add it.');
      return;
    }
    const c = item.data;
    const created = store.connectors.create({
      kind: c.connectorKind,
      label: uniqueConnectorLabel(c.label),
      transport: c.connectorKind === 'http-mcp' ? 'http' : 'stdio',
      config: c.connectorKind === 'http-mcp' ? { url: c.url } : { command: c.command, ...(c.args ? { args: c.args } : {}) },
    });
    result.changed.connectors.push(created);
    entry(item, 'add', 'Added without a token. Add one in Connectors if it needs one.');
    link(item, created.id, connectorData(created));
  }

  function uniqueConnectorLabel(wanted: string): string {
    const taken = new Set(store.connectors.list().map((c) => c.label));
    if (!taken.has(wanted)) return wanted;
    for (let n = 2; ; n++) if (!taken.has(`${wanted} ${n}`)) return `${wanted} ${n}`;
  }

  /* ---------------- skills ---------------- */


  function writeSkill(id: Id, patch: Record<string, unknown>): Skill {
    const p = patch as Partial<PackItemOf<'skill'>['data']>;
    let skill = store.skills.require(id);
    if (p.slug && p.slug !== skill.slug && !store.skills.bySlug(p.slug)) {
      skill = store.skills.rename(id, p.slug, p.title ?? skill.title, IMPORTED);
    }
    skill = store.skills.edit(id, {
      ...(p.title !== undefined ? { title: p.title } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.body !== undefined ? { body: p.body } : {}),
      ...(p.skillVersion !== undefined ? { version: p.skillVersion } : {}),
      ...(p.author !== undefined ? { author: p.author } : {}),
      ...(p.license !== undefined ? { license: p.license } : {}),
      ...(p.category !== undefined ? { category: p.category } : {}),
      ...(p.tags !== undefined ? { tags: p.tags } : {}),
    }, IMPORTED);
    result.changed.skills.push(skill);
    return skill;
  }

  function applySkill(item: PackItemOf<'skill'>, known: PackLink | undefined): void {
    const linked = known?.localId ? store.skills.get(known.localId) : undefined;
    if (linked) {
      update(
        item,
        skillData(linked),
        (patch) => writeSkill(linked.id, patch),
        () => store.skills.remove(linked.id),
        linked.id,
        () => skillData(store.skills.require(linked.id)),
      );
      return;
    }
    if (item.deleted) return gone(item);

    // One this workspace made on its own, under the same slug: a starter skill,
    // or one somebody pasted. Identical links up; different is a choice.
    const sameSlug = store.skills.bySlug(item.data.slug);
    if (sameSlug && !links.byLocal('skill', sameSlug.id)) {
      if (samePackData(skillData(sameSlug), item.data)) {
        entry(item, 'unchanged', 'Already here.');
        link(item, sameSlug.id, item.data);
        return;
      }
      if (offer(planReplace(item))) {
        writeSkill(sameSlug.id, item.data);
        entry(item, 'update', 'Replaced the one here.');
        link(item, sameSlug.id, skillData(store.skills.require(sameSlug.id)));
      } else {
        entry(item, 'choice', 'One with this name is already here.');
      }
      return;
    }
    if (sameSlug) {
      entry(item, 'skipped', 'Another shared skill here already uses this name.');
      return;
    }

    const { skill } = store.skills.upsert({
      slug: item.data.slug,
      title: item.data.title,
      description: item.data.description,
      body: item.data.body,
      version: item.data.skillVersion,
      author: item.data.author,
      license: item.data.license,
      category: item.data.category,
      tags: item.data.tags,
      source: 'paste',
      sourcePath: null,
      versionMeta: IMPORTED,
    });
    result.changed.skills.push(skill);
    entry(item, 'add');
    link(item, skill.id, skillData(skill));
  }

  /* ---------------- bots ---------------- */

  /** Skill slugs to this workspace's skill ids, fetching from the library when it has one. */
  function skillIdsFor(slugs: readonly string[]): Id[] {
    const ids: Id[] = [];
    for (const slug of slugs) {
      let skill = store.skills.bySlug(slug);
      if (!skill) {
        const installed = installStarterSkill(store, slug);
        if (installed) {
          skill = installed.skill;
          if (installed.added) {
            if (!result.fromLibrary.includes(slug)) result.fromLibrary.push(slug);
            result.changed.skills.push(skill);
          }
        }
      }
      if (skill) ids.push(skill.id);
      else if (!result.missingSkills.includes(slug)) result.missingSkills.push(slug);
    }
    return ids;
  }

  /**
   * The bot's connector ids once it should use these kinds and these custom
   * connectors. Rows the pack does not speak for -- a custom connector this
   * machine added on its own -- are kept as they are.
   */
  function connectorIdsFor(current: readonly Id[], kinds: readonly string[], customs: readonly string[]): Id[] {
    const all = store.connectors.list();
    const byId = new Map(all.map((c) => [c.id, c] as const));
    const out: Id[] = [];
    const covered = new Set<string>();
    for (const id of current) {
      const c = byId.get(id);
      if (!c) continue;
      if (CUSTOM_KINDS.has(c.kind)) {
        const l = links.byLocal('connector', c.id);
        if (!l || customs.includes(l.itemId)) out.push(id);
      } else if (kinds.includes(c.kind)) {
        out.push(id);
        covered.add(c.kind);
      }
    }
    for (const kind of kinds) {
      if (covered.has(kind)) continue;
      const mine = all.filter((c) => c.kind === kind);
      const pick = mine.find((c) => c.status === 'ready') ?? mine[0];
      if (pick) out.push(pick.id);
    }
    for (const ref of customs) {
      const l = links.byItem(ref);
      if (l?.localId && byId.has(l.localId) && !out.includes(l.localId)) out.push(l.localId);
    }
    return out;
  }

  function uniqueBotName(wanted: string): string {
    if (!store.bots.findByName(wanted)) return wanted;
    for (let n = 2; ; n++) if (!store.bots.findByName(`${wanted} ${n}`)) return `${wanted} ${n}`;
  }

  function localBotData(bot: Bot): PackItemOf<'bot'>['data'] {
    return botData(bot, indexOf(store, links));
  }

  /**
   * This bot as the guard should see it.
   *
   * A connector kind nobody has connected here, and a custom connector nobody
   * added here, cannot be bound to anything, so the bot not having them is not
   * a choice this machine made -- and treating it as one would re-suggest
   * "gave Coder more connectors: Linear" on every update, for a connector that
   * suggestion could not attach anyway. Once someone here connects Linear, a
   * later version that names it is a real widening and is asked about.
   */
  function comparableBot(
    local: PackItemOf<'bot'>['data'],
    incoming: PackItemOf<'bot'>['data'],
  ): PackItemOf<'bot'>['data'] {
    const have = new Set(store.connectors.list().map((c) => c.kind));
    const unbindableKinds = incoming.connectorKinds.filter((k) => !have.has(k) && !local.connectorKinds.includes(k));
    const unbindableCustoms = incoming.customConnectors.filter((ref) => {
      const l = links.byItem(ref);
      return !(l?.localId && store.connectors.get(l.localId)) && !local.customConnectors.includes(ref);
    });
    return {
      ...local,
      connectorKinds: [...local.connectorKinds, ...unbindableKinds],
      customConnectors: [...local.customConnectors, ...unbindableCustoms],
    };
  }

  function applyBot(item: PackItemOf<'bot'>, known: PackLink | undefined): void {
    const local = known?.localId ? store.bots.get(known.localId) : undefined;
    if (local && !local.archived) {
      update(
        item,
        comparableBot(localBotData(local), item.data),
        (patch) => {
          const p = patch as Partial<PackItemOf<'bot'>['data']>;
          const current = store.bots.require(local.id);
          const now = localBotData(current);
          const next: Partial<Bot> = {};
          if (p.name !== undefined && p.name !== current.name) {
            const other = store.bots.findByName(p.name);
            if (!other || other.id === current.id) next.name = p.name;
          }
          if (p.avatar !== undefined) next.avatar = p.avatar;
          if (p.role !== undefined) next.role = p.role;
          if (p.systemPrompt !== undefined) next.systemPrompt = p.systemPrompt;
          if (p.modelPolicy !== undefined) {
            // A pack's model policy says the runtime too: none in it is the workspace's (core agentRuntime.ts).
            next.modelPolicy = p.modelPolicy;
            next.runtime = null;
          }
          if (p.approvalPolicy !== undefined) next.approvalPolicy = p.approvalPolicy;
          if (p.budgetUsd !== undefined) next.budgetUsd = p.budgetUsd;
          if (p.connectorKinds !== undefined || p.customConnectors !== undefined) {
            next.connectorIds = connectorIdsFor(
              current.connectorIds,
              p.connectorKinds ?? now.connectorKinds,
              p.customConnectors ?? now.customConnectors,
            );
          }
          if (p.skillSlugs !== undefined) next.skillIds = skillIdsFor(p.skillSlugs);
          result.changed.bots.push(store.bots.update(local.id, next));
        },
        () => store.bots.archive(local.id),
        local.id,
        () => localBotData(store.bots.require(local.id)),
      );
      const after = store.bots.get(local.id);
      if (item.data.worksOnRepo && after && !after.archived && after.repoId === null) result.repoBots.push(after.name);
      return;
    }
    if (item.deleted) return gone(item);

    const plan = planCreate(item);
    for (const s of plan.suggestions) offer(s);
    const data = { ...item.data, ...(plan.data as Partial<PackItemOf<'bot'>['data']>) };
    for (const s of plan.suggestions) if (accept.has(s.id)) Object.assign(data, s.patch);

    const created = store.bots.create({
      name: uniqueBotName(data.name),
      role: data.role,
      systemPrompt: data.systemPrompt,
      approvalPolicy: data.approvalPolicy,
      modelPolicy: data.modelPolicy,
      avatar: data.avatar,
      connectorIds: connectorIdsFor([], data.connectorKinds, data.customConnectors),
      skillIds: skillIdsFor(data.skillSlugs),
    });
    const bot = data.budgetUsd > 0 ? store.bots.update(created.id, { budgetUsd: data.budgetUsd }) : created;
    // Every bot has a DM from the start, the same as one made on the create screen.
    store.channels.dmFor(bot.id, bot.name);
    result.changed.bots.push(bot);
    if (data.worksOnRepo) result.repoBots.push(bot.name);
    entry(item, 'add', bot.name !== item.data.name ? `Added as ${bot.name}: that name was taken.` : null);
    link(item, bot.id, localBotData(bot));
  }

  function localBotFor(botItemId: string): Bot | undefined {
    const l = links.byItem(botItemId);
    const bot = l?.localId ? store.bots.get(l.localId) : undefined;
    return bot && !bot.archived ? bot : undefined;
  }

  function botItemFor(botId: Id): string {
    return links.byLocal('bot', botId)?.itemId ?? `local-${botId}`;
  }

  /* ---------------- routines ---------------- */

  function validCron(cron: string | null): boolean {
    if (cron === null) return true;
    try {
      assertValidCron(cron);
      return true;
    } catch {
      return false;
    }
  }

  function applyRoutine(item: PackItemOf<'routine'>, known: PackLink | undefined): void {
    const local = known?.localId ? store.routines.get(known.localId) : undefined;
    if (local) {
      update(
        item,
        routineData(local, botItemFor(local.botId)),
        (patch) => {
          const p = patch as Partial<PackItemOf<'routine'>['data']>;
          const next: Partial<Routine> = {};
          if (p.name !== undefined) next.name = p.name;
          if (p.instructionMd !== undefined) next.instructionMd = p.instructionMd;
          if (p.scheduleCron !== undefined && validCron(p.scheduleCron)) next.scheduleCron = p.scheduleCron;
          if (p.toolAllowlist !== undefined) next.toolAllowlist = p.toolAllowlist;
          if (p.enabled !== undefined) next.enabled = p.enabled;
          if (p.bot !== undefined) {
            const bot = localBotFor(p.bot);
            if (bot) next.botId = bot.id;
          }
          // Re-armed or disarmed by the scheduler's own rule (see routine.update).
          const merged = { ...store.routines.require(local.id), ...next };
          next.nextRunAt = merged.enabled && merged.scheduleCron ? nextRunAt(merged.scheduleCron, new Date(), merged.timezone) : null;
          result.changed.routines.push(store.routines.update(local.id, next));
        },
        () => store.routines.remove(local.id),
        local.id,
        () => {
          const r = store.routines.require(local.id);
          return routineData(r, botItemFor(r.botId));
        },
      );
      const after = store.routines.get(local.id);
      if (after && !after.enabled) result.switchedOff.push(after.name);
      return;
    }
    if (item.deleted) return gone(item);

    const bot = localBotFor(item.data.bot);
    if (!bot) {
      entry(item, 'skipped', 'Its agent is not on this computer.');
      return;
    }
    if (!validCron(item.data.scheduleCron)) {
      entry(item, 'skipped', 'Its schedule could not be read.');
      return;
    }
    const plan = planCreate(item);
    const created = store.routines.create({
      botId: bot.id,
      name: item.data.name,
      instructionMd: item.data.instructionMd,
      toolAllowlist: item.data.toolAllowlist,
      sourceThreadId: null,
      scheduleCron: item.data.scheduleCron,
    });
    // `create` switches a routine on. One that arrives from somebody else is
    // off until a person here turns it on, so it cannot fire twice.
    const routine = store.routines.update(created.id, { enabled: plan.data.enabled as boolean, nextRunAt: null });
    result.changed.routines.push(routine);
    result.switchedOff.push(routine.name);
    entry(item, 'add', 'Arrives switched off.');
    link(item, routine.id, routineData(routine, item.data.bot));
  }


  /* ---------------- triggers ---------------- */

  function applyTrigger(item: PackItemOf<'trigger'>, known: PackLink | undefined): void {
    const local = known?.localId ? store.triggers.get(known.localId) : undefined;
    if (local) {
      update(
        item,
        triggerData(local, botItemFor(local.botId)),
        (patch) => {
          const p = patch as Partial<PackItemOf<'trigger'>['data']>;
          const next: Parameters<Store['triggers']['update']>[1] = {};
          if (p.name !== undefined) next.name = p.name;
          if (p.instructionMd !== undefined) next.instructionMd = p.instructionMd;
          if (p.toolAllowlist !== undefined) next.toolAllowlist = p.toolAllowlist;
          if (p.repoFilter !== undefined) next.repoFilter = p.repoFilter;
          if (p.actorLogin !== undefined) next.actorLogin = p.actorLogin;
          if (p.enabled !== undefined) next.enabled = p.enabled;
          if (p.triggerKind !== undefined) next.kind = p.triggerKind;
          result.changed.triggers.push(store.triggers.update(local.id, next));
        },
        () => store.triggers.remove(local.id),
        local.id,
        () => {
          const t = store.triggers.require(local.id);
          return triggerData(t, botItemFor(t.botId));
        },
      );
      const after = store.triggers.get(local.id);
      if (after && !after.enabled) result.switchedOff.push(after.name);
      return;
    }
    if (item.deleted) return gone(item);

    const bot = localBotFor(item.data.bot);
    if (!bot) {
      entry(item, 'skipped', 'Its agent is not on this computer.');
      return;
    }
    const kind = triggerEntry(item.data.triggerKind);
    if (!kind) {
      entry(item, 'skipped', 'This app does not know that kind of event.');
      return;
    }
    if ((kind.requires.actorLogin && !item.data.actorLogin) || (kind.requires.repoFilter && !item.data.repoFilter)) {
      entry(item, 'skipped', 'It does not say whose it is or which repository, so it would never fire.');
      return;
    }
    const plan = planCreate(item);
    const secretRef = `trigger:${newId('tev')}`;
    const created = store.triggers.create({
      botId: bot.id,
      name: item.data.name,
      kind: item.data.triggerKind,
      instructionMd: item.data.instructionMd,
      secretRef,
      toolAllowlist: item.data.toolAllowlist,
      sourceThreadId: null,
      repoFilter: item.data.repoFilter,
      actorLogin: item.data.actorLogin,
    });
    const trigger = store.triggers.update(created.id, { enabled: plan.data.enabled as boolean });
    // Its own secret, minted here. The sender's never travels.
    pendingSecrets.push({ ref: secretRef, secret: mintTriggerSecret() });
    result.changed.triggers.push(trigger);
    result.switchedOff.push(trigger.name);
    entry(item, 'add', 'Arrives switched off, with its own secret. Make a new secret on it to set up the webhook.');
    link(item, trigger.id, triggerData(trigger, item.data.bot));
  }

  /* ---------------- knowledge and templates ---------------- */

  function knowledgeNow(): PackItemOf<'knowledge'>['data'] {
    return { markdown: store.workspace.get().knowledgeMd };
  }

  function applyKnowledge(item: PackItemOf<'knowledge'>, known: PackLink | undefined): void {
    const write = (patch: Record<string, unknown>): void => {
      if (typeof patch.markdown === 'string') {
        store.workspace.update({ knowledgeMd: patch.markdown });
        result.changed.knowledge = true;
      }
    };
    if (known?.localId) {
      update(item, knowledgeNow(), write, () => write({ markdown: '' }), 'workspace', knowledgeNow);
      return;
    }
    if (item.deleted) return gone(item);
    const here = knowledgeNow();
    if (!here.markdown.trim() || samePackData(here, item.data)) {
      if (!samePackData(here, item.data)) write(item.data);
      entry(item, samePackData(here, item.data) ? 'unchanged' : 'add');
      link(item, 'workspace', knowledgeNow());
      return;
    }
    if (offer(planReplace(item))) {
      write(item.data);
      entry(item, 'update', 'Replaced the one here.');
      link(item, 'workspace', knowledgeNow());
    } else {
      entry(item, 'choice', 'This workspace already has a knowledge page.');
    }
  }

  function applyTemplate(item: PackItemOf<'template'>): void {
    const i = state.templates.findIndex((t) => t.id === item.id);
    if (item.deleted) {
      if (i >= 0) state.templates.splice(i, 1);
      entry(item, i >= 0 ? 'update' : 'unchanged', i >= 0 ? 'Removed.' : null);
    } else {
      if (i >= 0) state.templates[i] = item;
      else state.templates.push(item);
      entry(item, i >= 0 ? 'update' : 'add');
    }
    link(item, item.id, item.data);
  }
}

/**
 * A pack made here earlier, brought back as it was (backup.ts). Unlike an
 * import, it goes back over newer edits and brings back what was deleted
 * since, because that is what was asked for: every answer is yes.
 */
export async function restorePack(deps: PackDeps, pack: Pack): Promise<PackImport> {
  /* Gives everything here now its number, so the old one can be put after it. */
  packFromWorkspace(deps);
  const state = deps.links.load();
  const version = new Map(state.links.map((l) => [l.itemId, l.version]));
  const wanted = new Set(pack.items.map((i) => i.id));
  deps.links.save({ ...state, links: state.links.filter((l) => l.localId !== null || !wanted.has(l.itemId)) });
  const again: Pack = { ...pack, items: pack.items.map((i) => ({ ...i, version: Math.max(i.version, version.get(i.id) ?? 0) + 1 })) };
  const asked = await applyPack(deps, again, { dryRun: true });
  const done = await applyPack(deps, again, { accept: asked.suggestions.map((s) => s.id) });
  /* An agent put away since is still here, only out of sight. */
  for (const l of deps.links.load().links) {
    if (l.kind === 'bot' && l.localId && wanted.has(l.itemId) && deps.store.bots.get(l.localId)?.archived) done.changed.bots.push(deps.store.bots.update(l.localId, { archived: false }));
  }
  return done;
}

/** How many of a pack's agents are different here now, or gone. */
export function packDiffers(deps: PackDeps, pack: Pack): number {
  const now = new Map(packFromWorkspace(deps).items.map((i) => [i.id, hashData(i.data)]));
  return pack.items.filter((i) => i.kind === 'bot' && now.get(i.id) !== hashData(i.data)).length;
}
