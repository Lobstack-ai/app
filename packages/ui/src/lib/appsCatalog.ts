import {
  BOT_TEMPLATES,
  CONNECTOR_CATEGORIES,
  CONNECTOR_USE_CASES,
  SKILL_CATEGORIES,
  SKILL_CATEGORY_LABELS,
  type Bot,
  type BotTemplate,
  type Connector,
  type ConnectorCatalogEntry,
  type ConnectorCategory,
  type ConnectorUseCase,
  type Id,
  type Skill,
  type SkillLibraryEntry,
} from '@harness/core';
import { offeredEntry, sameService } from './connector.js';

/*
 * APPS & SKILLS, AS ONE WINDOW (Brandon, 2026-10-27: "like Grok's").
 *
 * Connectors and Skills were two pages in the Tools room, each with its own
 * shelves and paragraphs. They are one window over the app now: a search
 * across both, a row of category chips, "Recommended for you", and a section
 * per category of two-column rows -- a logo, a name, one pill.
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
 * The chip that is on. `cat:` is a catalogue category, `use:` a kind of work
 * (the old "Any work" bar, now under More), `skills` every skill,
 * `recommended` the whole of "Recommended for you" (its View all).
 */
export type AppsFilter = 'all' | 'skills' | 'recommended' | `cat:${ConnectorCategory}` | `use:${ConnectorUseCase}`;

/** A page inside the window, in place of the grid (a back arrow returns). */
export type AppsPage =
  | { kind: 'connected' }
  | { kind: 'app'; connectorId: Id }
  | { kind: 'skill'; skillId: Id }
  | { kind: 'paste' };

/** The small sheet over the grid: adding an app, or a skill from the library. */
export type AppsSheet = { kind: 'add'; connectorKind: string } | { kind: 'skill'; slug: string };

export interface AppsOpen {
  filter: AppsFilter;
  /** What the search starts with -- a test, or a link that searched. */
  query?: string;
  page?: AppsPage | null;
  sheet?: AppsSheet | null;
}

/** The old Skills page's tabs; both land on the Skills chip now. */
export type LegacySkillsTab = 'installed' | 'library';

/** Where an old Connectors or Skills link opens the window. */
export function appsOpenFor(
  link: { kind: 'connectors' } | { kind: 'skills'; tab?: LegacySkillsTab } | { kind: 'connector_add'; connectorKind: string },
): AppsOpen {
  if (link.kind === 'skills') return { filter: 'skills' };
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
 * old rows still open (`legacy`) and the Browser, which every agent has.
 * Custom servers are rows like the rest, on Files & Custom.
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
        soon: entry.status === 'requested',
      };
    });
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
      ...e.examples,
      ...e.sampleTools.map((t) => t.replace(/[_-]+/g, ' ')),
      ...(e.useCases ?? []).map((u) => USE_LABEL.get(u) ?? u),
    ]
      .join(' ')
      .toLowerCase();
  }
  return [item.name, item.key.replace(/-/g, ' '), item.description, skillCategoryLabel(item.category), 'skill']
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

/** The categories that earn a chip of their own, in this order; the rest are under More. */
const HEAD_CATEGORIES: readonly ConnectorCategory[] = ['work', 'calendar', 'messaging', 'code'];

/**
 * All and Skills first, then four categories, then More: the categories left,
 * and the kinds of work. Only categories with something in them.
 */
export function chipsFor(apps: readonly AppItem[]): { head: Chip[]; more: Chip[]; work: Chip[] } {
  const present = CONNECTOR_CATEGORIES.filter((c) => apps.some((a) => a.entry.category === c.id));
  const head = HEAD_CATEGORIES.map((id) => present.find((c) => c.id === id)).filter((c): c is (typeof present)[number] => Boolean(c));
  const more = present.filter((c) => !head.includes(c));
  const work = CONNECTOR_USE_CASES.filter((u) => apps.some((a) => (a.entry.useCases ?? []).includes(u.id)));
  return {
    head: [
      { id: 'all', label: 'All' },
      { id: 'skills', label: 'Skills' },
      ...head.map((c) => ({ id: `cat:${c.id}` as AppsFilter, label: c.label })),
    ],
    more: more.map((c) => ({ id: `cat:${c.id}` as AppsFilter, label: c.label })),
    work: work.map((u) => ({ id: `use:${u.id}` as AppsFilter, label: `For ${u.label.toLowerCase()}` })),
  };
}

export function filterLabel(filter: AppsFilter): string {
  if (filter === 'all') return 'All';
  if (filter === 'skills') return 'Skills';
  if (filter === 'recommended') return 'Recommended for you';
  if (filter.startsWith('cat:')) return CATEGORY_LABEL.get(filter.slice(4)) ?? 'Apps';
  return `For ${(USE_LABEL.get(filter.slice(4)) ?? '').toLowerCase()}`;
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
 * "Recommended for you", honestly: what the workspace's own agents' jobs name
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

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

export interface AppsSection {
  id: string;
  title: string;
  items: AppsItem[];
  /** More than shown: "View all" turns this chip on. */
  viewAll?: AppsFilter;
}

/** How many rows a section shows before "View all" (three rows of two). */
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
  for (const c of SKILL_CATEGORIES) {
    const items = skills.filter((s) => s.category === c && !s.skillId);
    if (items.length > 0) shelves.push({ id: `skills:${c}`, title: SKILL_CATEGORY_LABELS[c], items });
  }
  return shelves;
}

/**
 * What the grid shows for a chip and a search.
 *
 * Searching looks across everything, whatever chip is on, and returns two
 * sections at most: Apps and Skills. With no search, All is Recommended, then
 * Skills, then a preview of each category; a chip is that one thing, in full.
 */
export function sectionsFor({
  filter,
  query,
  apps,
  skills,
  recommended,
}: {
  filter: AppsFilter;
  query: string;
  apps: readonly AppItem[];
  skills: readonly SkillItem[];
  recommended: readonly AppsItem[];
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
  if (filter === 'recommended') return recommended.length > 0 ? [{ id: 'recommended', title: 'Recommended for you', items: [...recommended] }] : [];
  if (filter.startsWith('cat:')) {
    const id = filter.slice(4);
    const items = sortApps(apps.filter((a) => a.entry.category === id));
    return items.length > 0 ? [{ id: filter, title: filterLabel(filter), items }] : [];
  }
  if (filter.startsWith('use:')) {
    const id = filter.slice(4) as ConnectorUseCase;
    const items = sortApps(apps.filter((a) => (a.entry.useCases ?? []).includes(id)));
    return items.length > 0 ? [{ id: filter, title: filterLabel(filter), items }] : [];
  }
  const out: AppsSection[] = [];
  if (recommended.length > 0) {
    out.push({
      id: 'recommended',
      title: 'Recommended for you',
      items: recommended.slice(0, SECTION_PREVIEW),
      ...(recommended.length > SECTION_PREVIEW ? { viewAll: 'recommended' as const } : {}),
    });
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
  for (const c of CONNECTOR_CATEGORIES) {
    const items = sortApps(apps.filter((a) => a.entry.category === c.id));
    if (items.length === 0) continue;
    out.push({
      id: `cat:${c.id}`,
      title: c.label,
      items: items.slice(0, SECTION_PREVIEW),
      ...(items.length > SECTION_PREVIEW ? { viewAll: `cat:${c.id}` as AppsFilter } : {}),
    });
  }
  return out;
}
