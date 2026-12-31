import {
  BOT_TEMPLATES,
  CATALOG_GROUPS,
  CATALOG_GROUP_LABELS,
  CONNECTOR_CATEGORIES,
  CONNECTOR_GROUP,
  CONNECTOR_USE_CASES,
  SKILL_CATEGORIES,
  SKILL_CATEGORY_LABELS,
  SKILL_GROUP,
  type Bot,
  type BotTemplate,
  type CatalogGroup,
  type Connector,
  type ConnectorCatalogEntry,
  type Id,
  type Skill,
  type SkillLibraryEntry,
} from '@harness/core';
import { offeredEntry, sameService } from './connector.js';

/*
 * APPS & SKILLS, AS ONE PAGE.
 *
 * Connectors and Skills were two pages in the Tools room, each with its own
 * shelves and paragraphs. They are one page now: a search across both, a row
 * of group tabs, and two-column rows -- a logo, a name, one pill.
 *
 * Sorted by need, not by a shop's idea of "recommended" (2026-12 sweep):
 * first the apps your own agents' jobs need and do not have yet, each saying
 * which agent and opening its conversation; then what is connected; then
 * everything else. The groups are the tabs only -- All used to repeat every
 * group as a heading of its own under the same tabs.
 *
 * Groups, not categories (Brandon, 2026-10-29: "too clustered with
 * categories"). The catalogue files every app on one of twenty-two shelves and
 * every skill on one of nineteen; the page shows the ten plain groups in
 * core's `CATALOG_GROUPS` instead -- three as tabs, the rest under More. A
 * group's tab holds its apps and its skills.
 *
 * This file is the window's arithmetic, without React: which rows there are,
 * which a search or a chip keeps, what is recommended and in what order, and
 * where every older link to Connectors or Skills lands. The store and the
 * tests read it; the window draws it.
 */

/* ------------------------------------------------------------------ */
/* What is open                                                        */
/* ------------------------------------------------------------------ */

/**
 * The tab that is on. `group:` is one of core's plain groups, apps and skills
 * both; `skills` every skill; `recommended` the whole of "Worth adding"
 * (its View all).
 */
export type AppsFilter = 'all' | 'skills' | 'recommended' | `group:${CatalogGroup}`;

/** A page inside the window, in place of the grid (a back arrow returns). */
export type AppsPage =
  | { kind: 'connected' }
  | { kind: 'app'; connectorId: Id }
  | { kind: 'skill'; skillId: Id }
  /** Approve and deny from a Telegram chat (it was under Settings › Computer). */
  | { kind: 'telegram' }
  | { kind: 'paste' };

/** The small sheet over the grid: adding an app, or a skill from the library. */
export type AppsSheet = { kind: 'add'; connectorKind: string } | { kind: 'skill'; slug: string };

export interface AppsOpen {
  filter: AppsFilter;
  /** What the search starts with -- a test, or a link that searched. */
  query?: string;
  page?: AppsPage | null;
  sheet?: AppsSheet | null;
  /** LobstackOS: which of the Store's shelves to open on, and the listing on it. */
  shelf?: string;
  /** The chip on it. */
  sub?: string;
  item?: string | null;
}

/** The old Skills page's tabs; both land on the Skills chip now. */
export type LegacySkillsTab = 'installed' | 'library';

/** Where an old Connectors or Skills link opens the window. */
export function appsOpenFor(
  link: { kind: 'connectors' } | { kind: 'skills'; tab?: LegacySkillsTab } | { kind: 'connector_add'; connectorKind: string },
): AppsOpen {
  if (link.kind === 'skills') return { filter: 'skills' };
  /* Telegram is where approvals are answered from a chat (Settings › Devices sends people here); its page offers the app too. */
  if (link.kind === 'connector_add' && (link.connectorKind === 'telegram' || link.connectorKind === 'telegram-approvals'))
    return { filter: 'all', page: { kind: 'telegram' } };
  if (link.kind === 'connector_add') return { filter: 'all', sheet: { kind: 'add', connectorKind: link.connectorKind } };
  return { filter: 'all' };
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

export interface AppItem {
  type: 'app';
  /** The catalogue kind. */
  key: string;
  name: string;
  entry: ConnectorCatalogEntry;
  /** A connector of this service is in the workspace (the first one's id). */
  connectorId: Id | null;
  /** Listed, not addable yet (`status: 'requested'`). */
  soon: boolean;
}

export interface SkillItem {
  type: 'skill';
  /** The slug. */
  key: string;
  name: string;
  description: string;
  /** A library shelf, or `yours` for one pasted, distilled or read from a folder. */
  category: (typeof SKILL_CATEGORIES)[number] | 'yours';
  /** Installed: its id. */
  skillId: Id | null;
  /** In the library, so Add can install it. */
  inLibrary: boolean;
}

export type AppsItem = AppItem | SkillItem;

export const isAdded = (item: AppsItem): boolean => (item.type === 'app' ? item.connectorId !== null : item.skillId !== null);

/**
 * Every app a person can browse: the catalogue, less the kinds only kept so
 * old rows still open (`legacy`), the Browser, which every agent has, and
 * whatever nobody can connect yet: a thing that can't be got isn't in a shop.
 * Custom servers are rows like the rest, under Productivity.
 */
export function appItems(catalog: readonly ConnectorCatalogEntry[], connectors: readonly Connector[]): AppItem[] {
  return catalog
    .filter((e) => !e.legacy && !e.builtIn)
    .map((entry) => {
      const have = entry.custom
        ? connectors.find((c) => c.kind === entry.kind)
        : connectors.find((c) => sameService(c.kind, entry.kind));
      return {
        type: 'app' as const,
        key: entry.kind,
        name: entry.label,
        entry,
        connectorId: have?.id ?? null,
        soon: entry.status === 'requested' && !entry.through,
      };
    })
    .filter((a) => !a.soon || a.connectorId !== null);
}

/** The library, marked against what is installed, plus every installed skill the library does not have. */
export function skillItems(library: readonly SkillLibraryEntry[], skills: readonly Skill[]): SkillItem[] {
  const bySlug = new Map(skills.map((s) => [s.slug, s]));
  const fromLibrary: SkillItem[] = library.map((e) => ({
    type: 'skill',
    key: e.slug,
    name: bySlug.get(e.slug)?.title ?? e.title,
    description: e.description,
    category: e.category,
    skillId: bySlug.get(e.slug)?.id ?? null,
    inLibrary: true,
  }));
  const known = new Set(library.map((e) => e.slug));
  const yours: SkillItem[] = skills
    .filter((s) => !known.has(s.slug))
    .map((s) => ({
      type: 'skill',
      key: s.slug,
      name: s.title || s.slug,
      description: s.description,
      category: 'yours',
      skillId: s.id,
      inLibrary: false,
    }));
  return [...yours, ...fromLibrary];
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

const CATEGORY_LABEL = new Map<string, string>(CONNECTOR_CATEGORIES.map((c) => [c.id, c.label]));
const USE_LABEL = new Map<string, string>(CONNECTOR_USE_CASES.map((u) => [u.id, u.label]));

/** The plain group an app is shown under. */
export const appGroup = (item: AppItem): CatalogGroup => CONNECTOR_GROUP[item.entry.category] ?? 'productivity';

/** The plain group a skill is shown under; one of yours has none. */
export const skillGroup = (item: SkillItem): CatalogGroup | null => (item.category === 'yours' ? null : SKILL_GROUP[item.category]);

export function skillCategoryLabel(category: SkillItem['category']): string {
  return category === 'yours' ? 'Your skills' : SKILL_CATEGORY_LABELS[category];
}

/**
 * Everything a row can be found by. The blurb, the examples and the sample
 * tools are not on the row any more -- Grok's rows are a name and a button --
 * but they are what somebody types: "invoice", "issue", "calendar".
 */
function haystack(item: AppsItem): string {
  if (item.type === 'app') {
    const e = item.entry;
    return [
      e.label,
      e.kind,
      e.blurb,
      CATEGORY_LABEL.get(e.category) ?? '',
      CATALOG_GROUP_LABELS[CONNECTOR_GROUP[e.category]] ?? '',
      ...e.examples,
      ...e.sampleTools.map((t) => t.replace(/[_-]+/g, ' ')),
      ...(e.useCases ?? []).map((u) => USE_LABEL.get(u) ?? u),
    ]
      .join(' ')
      .toLowerCase();
  }
  const group = skillGroup(item);
  return [item.name, item.key.replace(/-/g, ' '), item.description, skillCategoryLabel(item.category), group ? CATALOG_GROUP_LABELS[group] : '', 'skill']
    .join(' ')
    .toLowerCase();
}

/** Every word, in any order: "github issues" finds GitHub. */
export function matchesSearch(item: AppsItem, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = haystack(item);
  return words.every((w) => hay.includes(w));
}

/** Names that start with what was typed come first, then the order they were in. */
export function searchItems<T extends AppsItem>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const hits = items.filter((i) => matchesSearch(i, q));
  const rank = (i: T): number => (i.name.toLowerCase().startsWith(q) ? 0 : i.name.toLowerCase().includes(q) ? 1 : 2);
  return hits
    .map((item, at) => ({ item, at }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.at - b.at)
    .map((x) => x.item);
}

/* ------------------------------------------------------------------ */
/* Chips                                                               */
/* ------------------------------------------------------------------ */

export interface Chip {
  id: AppsFilter;
  label: string;
}

/**
 * The groups that earn a tab of their own, in this order; the rest are under
 * More. All and Skills come first, so three groups: more tabs than that is a
 * row nobody reads to the end.
 */
export const HEAD_GROUPS: readonly CatalogGroup[] = ['productivity', 'communication', 'code'];

const groupChip = (g: CatalogGroup): Chip => ({ id: `group:${g}`, label: CATALOG_GROUP_LABELS[g] });

/**
 * All and Skills first, then the head groups, then More: the groups left.
 * Only groups with something in them, an app or a skill.
 */
export function chipsFor(apps: readonly AppItem[], skills: readonly SkillItem[] = []): { head: Chip[]; more: Chip[] } {
  const present = CATALOG_GROUPS.map((g) => g.id).filter(
    (g) => apps.some((a) => appGroup(a) === g) || skills.some((s) => skillGroup(s) === g),
  );
  const head = HEAD_GROUPS.filter((g) => present.includes(g));
  const more = present.filter((g) => !head.includes(g));
  return {
    head: [{ id: 'all', label: 'All' }, { id: 'skills', label: 'Skills' }, ...head.map(groupChip)],
    more: more.map(groupChip),
  };
}

export function filterLabel(filter: AppsFilter): string {
  if (filter === 'all') return 'All';
  if (filter === 'skills') return 'Skills';
  if (filter === 'recommended') return 'Worth adding';
  return CATALOG_GROUP_LABELS[filter.slice(6) as CatalogGroup] ?? 'Apps';
}

/* ------------------------------------------------------------------ */
/* Recommended                                                         */
/* ------------------------------------------------------------------ */

/**
 * The apps most people reach for first. Gmail and Google Calendar go through
 * Zapier until Google admits Lobstack, so Zapier stands for them here.
 */
export const COMMON_KINDS: readonly string[] = ['zapier', 'slack', 'notion-hosted', 'github', 'linear-hosted', 'stripe-hosted'];

/** The template an agent was made from: no id is stored on a bot, so by its role, then its name. */
export function templateFor(bot: Pick<Bot, 'role' | 'name'>, templates: readonly BotTemplate[] = BOT_TEMPLATES): BotTemplate | undefined {
  const role = bot.role.trim().toLowerCase();
  return (
    (role ? templates.find((t) => t.role.trim().toLowerCase() === role) : undefined) ??
    templates.find((t) => t.name.trim().toLowerCase() === bot.name.trim().toLowerCase())
  );
}

/**
 * "Worth adding", honestly: what the workspace's own agents' jobs name
 * (their templates' connectors, then the ones that make the job better), then
 * the common ones -- never one already added, one that cannot be added yet,
 * or a custom server. Then the skills those jobs start with, not yet added.
 */
export function recommendedFor({
  apps,
  skills,
  bots,
  catalog,
  templates = BOT_TEMPLATES,
  limit = 12,
}: {
  apps: readonly AppItem[];
  skills: readonly SkillItem[];
  bots: readonly Pick<Bot, 'role' | 'name' | 'archived'>[];
  catalog: readonly ConnectorCatalogEntry[];
  templates?: readonly BotTemplate[];
  limit?: number;
}): AppsItem[] {
  const jobs = bots.filter((b) => !b.archived).map((b) => templateFor(b, templates)).filter((t): t is BotTemplate => Boolean(t));
  const wanted = [...jobs.flatMap((t) => t.connectorKinds), ...jobs.flatMap((t) => t.moreConnectorKinds), ...COMMON_KINDS];
  const out: AppsItem[] = [];
  const seen = new Set<string>();
  for (const kind of wanted) {
    const offered = offeredEntry(catalog, kind)?.kind ?? kind;
    if (seen.has(offered)) continue;
    seen.add(offered);
    const item = apps.find((a) => a.key === offered);
    if (!item || item.soon || item.entry.custom || item.connectorId) continue;
    out.push(item);
  }
  const skillSlugs = [...new Set(jobs.flatMap((t) => t.skillSlugs))];
  const skillPicks = skillSlugs
    .map((slug) => skills.find((s) => s.key === slug))
    .filter((s): s is SkillItem => Boolean(s && !s.skillId && s.inLibrary))
    .slice(0, 2);
  const appRoom = Math.max(0, limit - skillPicks.length);
  return [...out.slice(0, appRoom), ...skillPicks];
}

/**
 * The apps your agents need: each live agent's job (its template) names the
 * apps it works with; the ones not connected yet are listed first, with the
 * agents that need them. A pressed agent opens its conversation, where it
 * says what it would do with the app.
 *
 * From the agents' own jobs, never a guess about what a person might like.
 * Not one already added, one that cannot be added yet, or a custom server.
 */
export function askedFor({
  apps,
  bots,
  catalog,
  templates = BOT_TEMPLATES,
}: {
  apps: readonly AppItem[];
  bots: readonly Pick<Bot, 'id' | 'role' | 'name' | 'archived'>[];
  catalog: readonly ConnectorCatalogEntry[];
  templates?: readonly BotTemplate[];
}): { items: AppItem[]; by: Record<string, Id[]> } {
  const by: Record<string, Id[]> = {};
  const items: AppItem[] = [];
  for (const bot of bots) {
    if (bot.archived) continue;
    const t = templateFor(bot, templates);
    if (!t) continue;
    for (const kind of t.connectorKinds) {
      const offered = offeredEntry(catalog, kind)?.kind ?? kind;
      const item = apps.find((a) => a.key === offered);
      if (!item || item.soon || item.entry.custom || item.connectorId) continue;
      if (!by[item.key]) {
        by[item.key] = [];
        items.push(item);
      }
      if (!by[item.key]!.includes(bot.id)) by[item.key]!.push(bot.id);
    }
  }
  return { items, by };
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

export interface AppsSection {
  id: string;
  title: string;
  items: AppsItem[];
  /** More than shown: "View all" turns this chip on. */
  viewAll?: AppsFilter;
  /** For "Your agents need these": which agents need each app, by its key. */
  askedBy?: Record<string, Id[]>;
}

/** How many rows a section shows before "View all" (three rows of two) -- Recommended and Skills. */
export const SECTION_PREVIEW = 6;

const TIER_RANK = { core: 0, standard: 1, specialist: 2 } as const;

/** Available before Soon, then core before specialist, then the catalogue's order. */
function appOrder(a: AppItem, b: AppItem): number {
  return Number(a.soon) - Number(b.soon) || TIER_RANK[a.entry.tier ?? 'standard'] - TIER_RANK[b.entry.tier ?? 'standard'];
}

function sortApps(items: readonly AppItem[]): AppItem[] {
  return items
    .map((item, at) => ({ item, at }))
    .sort((a, b) => appOrder(a.item, b.item) || a.at - b.at)
    .map((x) => x.item);
}

function skillShelves(skills: readonly SkillItem[]): AppsSection[] {
  const shelves: AppsSection[] = [];
  const yours = skills.filter((s) => s.skillId !== null);
  /* Added first, as their own shelf: what you have is what you came to change. */
  if (yours.length > 0) shelves.push({ id: 'skills:added', title: 'Your skills', items: yours });
  for (const g of CATALOG_GROUPS) {
    const items = skills.filter((s) => !s.skillId && skillGroup(s) === g.id);
    if (items.length > 0) shelves.push({ id: `skills:${g.id}`, title: g.label, items });
  }
  return shelves;
}

/**
 * What the grid shows for a chip and a search.
 *
 * Searching looks across everything, whatever chip is on, and returns two
 * sections at most: Apps and Skills. With no search, All is: what your agents
 * need, what is connected, a few skills, then every other app in one list
 * (the tabs narrow it by group; All no longer repeats each group as a
 * heading). A group's tab is its apps, then its skills, in full.
 */
export function sectionsFor({
  filter,
  query,
  apps,
  skills,
  recommended,
  asked = { items: [], by: {} },
}: {
  filter: AppsFilter;
  query: string;
  apps: readonly AppItem[];
  skills: readonly SkillItem[];
  recommended: readonly AppsItem[];
  asked?: { items: readonly AppItem[]; by: Record<string, Id[]> };
}): AppsSection[] {
  if (query.trim()) {
    const a = searchItems(apps, query);
    const s = searchItems(skills, query);
    return [
      ...(a.length > 0 ? [{ id: 'search:apps', title: 'Apps', items: a }] : []),
      ...(s.length > 0 ? [{ id: 'search:skills', title: 'Skills', items: s }] : []),
    ];
  }
  if (filter === 'skills') return skillShelves(skills);
  if (filter === 'recommended') return recommended.length > 0 ? [{ id: 'recommended', title: 'Worth adding', items: [...recommended] }] : [];
  if (filter.startsWith('group:')) {
    const id = filter.slice(6) as CatalogGroup;
    const a = sortApps(apps.filter((x) => appGroup(x) === id));
    const s = skills.filter((x) => skillGroup(x) === id);
    return [
      ...(a.length > 0 ? [{ id: `${filter}:apps`, title: 'Apps', items: a }] : []),
      ...(s.length > 0 ? [{ id: `${filter}:skills`, title: 'Skills', items: s }] : []),
    ];
  }
  const out: AppsSection[] = [];
  const placed = new Set<string>();
  if (asked.items.length > 0) {
    out.push({ id: 'asked', title: 'Your agents need these', items: [...asked.items], askedBy: asked.by });
    for (const a of asked.items) placed.add(a.key);
  }
  const connected = sortApps(apps.filter((a) => a.connectorId && !placed.has(a.key)));
  if (connected.length > 0) {
    out.push({ id: 'connected', title: 'Connected', items: connected });
    for (const a of connected) placed.add(a.key);
  }
  const skillPreview = [...skills.filter((s) => !s.skillId && s.inLibrary), ...skills.filter((s) => s.skillId)];
  if (skillPreview.length > 0) {
    out.push({
      id: 'skills',
      title: 'Skills',
      items: skillPreview.slice(0, SECTION_PREVIEW),
      ...(skillPreview.length > SECTION_PREVIEW ? { viewAll: 'skills' as const } : {}),
    });
  }
  const rest = sortApps(apps.filter((a) => !placed.has(a.key)));
  if (rest.length > 0) out.push({ id: 'more', title: out.length > 0 ? 'More apps' : 'Apps', items: rest });
  return out;
}
