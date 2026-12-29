import { BOT_TEMPLATE_GROUPS, BOT_TEMPLATES, CATALOG_GROUPS, SKILL_CATEGORY_LABELS, starterSkill, TEAM_TEMPLATES, templateAvatar, type ApprovedPayee, type BotTemplate, type Connector, type ConnectorCatalogEntry, type LocalDetectView, type PaidService, type Skill, type SkillLibraryEntry, type SkillUpdate } from '@harness/core';
import { appGroup, appItems, matchesSearch, skillItems, type AppItem, type SkillItem } from '../../../lib/appsCatalog.js';
import { toolLabel } from '../../../lib/connector.js';
import { draftFrom } from '../agents/draft.js';
import type { WallInfo } from '../../wallpaper.js';
import { badgeFile } from '../../custom/shelf.js';
import programs from './astac.json';

/*
 * Everything the Store lists, as one kind of thing: a name, what it is, what
 * it can touch, and whether it is here. Every fact comes from where it really
 * lives (the app catalogue, the skill library, the templates, Ollama's
 * library, the paid services). Nothing is rated, sized or priced by us.
 */

export type Shelf = 'agents' | 'apps' | 'services' | 'models' | 'lob' | 'skills' | 'looks' | 'drivers';
/** Robotics is a look across the shelves, not a shelf: an agent for robots is still an agent. */
export type Page = 'discover' | Shelf | 'robotics' | 'shelf' | 'installed' | 'updates' | 'publish';
export type Mark = { k: 'app'; kind: string } | { k: 'brand'; id: string } | { k: 'icon'; src: string } | { k: 'face'; avatar: string | null; id: string; name: string } | { k: 'tile'; path: string; tone?: number } | { k: 'wall'; wall: string } | { k: 'letter'; name: string; tone: number };
export type Touch = readonly ['yes' | 'ask' | 'no', string];

export interface Listing {
  /** `own:markets`, `app:github`, `skill:code-review`, `agent:ledger`, `team:sales`, `coder:codex`, `service:host`, `model:gemma4:12b`, `plan:claude`, `pkg:requests`, `look:sea`. */
  id: string;
  shelf: Shelf;
  /** The chip it is under. */
  sub: string;
  name: string;
  line: string;
  about: string;
  /** Under the line: what it is, in two or three words. */
  kind: string;
  mark: Mark;
  /** Who made it, when that isn't Lobstack. */
  maker: string | null;
  /** Lobstack wrote it and stands behind it. */
  ours: boolean;
  have: boolean;
  /** On this computer, but broken. */
  bad?: boolean;
  update?: boolean;
  /** Why it can't be got here. */
  cannot?: string | undefined;
  touch: readonly Touch[];
  app?: AppItem;
  skill?: SkillItem;
  template?: BotTemplate;
  team?: string;
  service?: PaidService;
  model?: LocalModel;
  pack?: Pack;
  wall?: string;
  /** Written in Astac: an agent, or parts for your own. */
  program?: Program;
  /** For people who build and run robots. */
  robots?: boolean;
}

const book = 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM8 7h7';
export const SHELVES: Record<Shelf, { name: string; icon: string; line: string }> = {
  agents: { name: 'Agents', icon: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 8 0 0 1 16 0', line: 'Agents that do the work. Each one shows what it can touch before you make it' },
  apps: { name: 'Apps', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', line: 'For your agents. You choose which agent uses which app' },
  services: { name: 'Services', icon: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5M16 13.5h.01', line: 'Things agents can pay for by the call. You see the price before anyone pays' },
  models: { name: 'Models', icon: 'M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7', line: 'Free ones run on this computer and never send your work anywhere. Cloud ones use a plan you have' },
  lob: { name: 'Packages', icon: 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14', line: 'Building blocks for code. A package can never touch more than the project it goes in' },
  skills: { name: 'Knowledge', icon: book, line: 'Playbooks agents can follow, and your own ways of working' },
  looks: { name: 'Customize', icon: 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4zM7.5 12.5h.01M10 8h.01M14.5 8h.01', line: 'Make LobstackOS look like yours' },
  drivers: { name: 'Hardware', icon: 'M6 7h12v10H6zM9 3v4M15 3v4M9 17v4M15 17v4M3 10h3M3 14h3M18 10h3M18 14h3', line: 'Drivers for graphics cards, printers and other devices' },
};
export const ROBOTICS = { name: 'Robotics', icon: 'M5 21h8M9 21v-5M9 16a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM10.5 11.5L15 5M15 5a2 2 0 1 0 0-.01M16.8 5.8L20 9M20 9l-2 2M20 9l1.5 2.5', line: 'Agents, playbooks and code for people who build and run robots' };
export const MAIN: ReadonlyArray<Shelf | 'robotics'> = ['agents', 'robotics', 'apps', 'models', 'looks', 'lob'];
export const MORE: readonly Shelf[] = ['services', 'skills', 'drivers'];

const low1 = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/* ---- apps ---- */

const readOnly = (scopes: readonly string[] | undefined): boolean => !!scopes?.length && scopes.every((s) => s === 'read' || s === 'offline_access' || /(^|[:._-])read(only)?$/i.test(s));
/** Whether connecting it takes a log-in or a key at all. */
export const locked = (e: ConnectorCatalogEntry): boolean => (e.auth !== 'none' && e.auth !== 'local') || e.fields.some((f) => f.secret);
export function appTouch(e: ConnectorCatalogEntry): Touch[] {
  const out: Touch[] = [['yes', `Read what you share from ${e.label}`]];
  if (e.risk === 'reads' || readOnly(e.scopes)) out.push(['no', e.risk === 'money' ? 'Move money, or change anything there' : 'Change anything there']);
  else if (e.risk === 'publishes') out.push(['ask', 'Post or send as you']);
  else if (e.risk === 'money') out.push(['ask', 'Charge, refund or move money']);
  else out.push(['ask', 'Change anything there']);
  if (e.kind === 'filesystem') out.push(['no', 'Go outside the folder you choose']);
  if (locked(e)) out.push(['no', 'See your password or key']);
  return out;
}
function appListing(a: AppItem, connectors: readonly Connector[]): Listing {
  const e = a.entry;
  const mine = connectors.find((c) => c.id === a.connectorId);
  const tools = e.sampleTools.slice(0, 4).map((t) => low1(toolLabel(t)));
  return {
    id: `app:${a.key}`,
    shelf: 'apps',
    sub: CATALOG_GROUPS.find((g) => g.id === appGroup(a))?.label ?? 'Productivity',
    name: a.name,
    line: e.blurb.split(/(?<=[.:]) /)[0]!.replace(/[.:]$/, ''),
    about: `${e.blurb}${tools.length > 0 ? ` With it, an agent can ${tools.join(', ')}.` : ''}`,
    kind: e.transport === 'stdio' ? 'Runs here' : 'Online',
    mark: { k: 'app', kind: a.key },
    // Files is this computer's own folder, nobody's product.
    maker: e.custom || e.kind === 'filesystem' ? null : a.name,
    ours: !e.custom,
    have: a.connectorId !== null,
    bad: mine?.status === 'error',
    ...(a.soon ? { cannot: e.pendingNote ?? `${a.name} can’t be added yet` } : {}),
    touch: appTouch(e),
    app: a,
  };
}

/** Lobstack's own, and here already. */
const MARKETS: Listing = {
  id: 'own:markets',
  shelf: 'apps',
  sub: 'Finance',
  name: 'Markets',
  line: 'One place for agents that watch and trade at accounts you connect',
  about: 'One place for agents that watch and trade at the exchange or broker you already use. Your money stays there. Prices come from there too, so until you connect one there are none to show',
  kind: 'Made by Lobstack',
  mark: { k: 'icon', src: '/desktop/markets.webp' },
  maker: null,
  ours: true,
  have: true,
  touch: [
    ['yes', 'Prices and balances at accounts you connect'],
    ['no', 'Hold your money, or move it out of an account'],
  ],
};

/* ---- knowledge ---- */

function skillListing(s: SkillItem, skills: readonly Skill[], updates: readonly SkillUpdate[]): Listing {
  const mine = skills.find((x) => x.id === s.skillId);
  return {
    id: `skill:${s.key}`,
    shelf: 'skills',
    sub: s.category === 'yours' ? 'Yours' : SKILL_CATEGORY_LABELS[s.category],
    name: s.name,
    line: s.description.split(/(?<!\b(?:e\.g|i\.e|vs|approx)\.)(?<=\.) /)[0]!.replace(/\.$/, '') || 'No description yet',
    about: s.description || 'No description yet. Say when to use it below, so agents know',
    kind: 'Playbook',
    mark: { k: 'tile', path: book },
    maker: null,
    ours: s.category !== 'yours',
    have: s.skillId !== null,
    update: updates.some((u) => u.skillId === s.skillId),
    ...(/^robot-/.test(s.key) ? { robots: true } : {}),
    touch: [
      ['yes', 'Be read by agents you give it to'],
      ['no', 'Do anything itself. It’s written instructions'],
    ],
    skill: { ...s, ...(mine ? { name: mine.title } : {}) },
  };
}
export const skillText = (slug: string): string | null => starterSkill(slug)?.file ?? null;

/* ---- agents ---- */

const draftTouch = (t: BotTemplate): Touch[] =>
  draftFrom(t.blurb, [], t).items.map((i) => [i.g === 'read' || i.g === 'own' ? 'yes' : i.g === 'ask' ? 'ask' : 'no', i.g === 'read' ? `Read ${low1(i.t)}` : i.t] as const);
export const CODERS = [
  { id: 'claude-code', name: 'Claude Code', by: 'Anthropic', brand: 'claude', plan: 'claude' },
  { id: 'codex', name: 'Codex', by: 'OpenAI', brand: 'openai', plan: 'openai' },
  { id: 'copilot', name: 'GitHub Copilot', by: 'GitHub', brand: 'githubcopilot', plan: 'githubcopilot' },
] as const;
const agentListing = (t: BotTemplate, mine: ReadonlySet<string>): Listing => ({
  id: `agent:${t.id}`,
  shelf: 'agents',
  sub: BOT_TEMPLATE_GROUPS.find((g) => g.id === t.group)?.title ?? 'Work',
  name: t.name,
  line: t.blurb.replace(/\.$/, ''),
  about: t.blurb,
  kind: 'Agent',
  mark: { k: 'face', id: t.id, name: t.name, avatar: templateAvatar(t.id) },
  maker: null,
  ours: true,
  have: mine.has(t.id),
  touch: draftTouch(t),
  template: t,
  ...(t.id === 'robot-keeper' ? { robots: true } : {}),
});

/* ---- written in Astac ---- */

/** What one says about itself. Made by scripts/store-astac.mjs, which reads what it can touch from the program. */
export interface Program {
  id: string;
  version: string;
  name: string;
  sub: string;
  line: string;
  about: string;
  needs: string[];
  doesnt: string;
  settings: Array<{ id: string; ask: string; kind: string; default: string; min?: number; max?: number }>;
  tests: number;
  /** Parts for your own programs, not an agent, and what they are. */
  library?: boolean;
  inside: Array<[name: string, says: string]>;
  robots?: boolean;
  recipes?: number;
  chapters?: number;
  can: string[];
  asksFirst: string[];
  sites: string[];
  runs: string | null;
  apps: string[];
}
const up1 = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const PROGRAMS = programs as unknown as readonly Program[];
const programListing = (x: Program, here: ReadonlySet<string>): Listing => ({
  id: `astac:${x.id}`,
  shelf: x.library ? 'lob' : 'agents',
  sub: x.sub,
  name: x.name,
  line: x.line,
  about: x.about,
  kind: x.library ? x.version : 'Written in Astac',
  mark: x.library ? { k: 'icon', src: badgeFile('astac') } : { k: 'face', id: `astac-${x.id}`, name: x.name, avatar: null },
  maker: null,
  ours: true,
  have: here.has(x.name.replace(/\W/g, '')),
  touch: [
    ...x.can.map((c) => ['yes', up1(c)] as const),
    ...x.apps.map((a) => ['yes', `Use an app called ${a}`] as const),
    ...x.sites.map((s) => ['yes', s === 'example.com' ? 'Open the one website you give it' : `Open ${s}`] as const),
    ...(x.library ? [['yes', 'What the program you use it in can already do'] as const] : []),
    ...x.asksFirst.map((c) => ['ask', up1(c)] as const),
    ['no', x.doesnt],
  ],
  program: x,
  ...(x.robots ? { robots: true } : {}),
});

/* ---- models ---- */

export interface LocalModel {
  /** Ollama's own name for it. */
  tag: string;
  name: string;
  by: string;
  brand: string;
  line: string;
  small?: boolean;
}
export const LOCAL: readonly LocalModel[] = [
  { tag: 'nemotron-3.5-lightning:30b', name: 'Nemotron 3.5 Lightning', by: 'NVIDIA', brand: 'nvidia', line: 'Quick all-rounder that reads very long files' },
  { tag: 'nemotron-3.5-bolt:e4b', name: 'Nemotron 3.5 Bolt E4B', by: 'NVIDIA', brand: 'nvidia', line: 'Small and quick, for sorting and short answers', small: true },
  { tag: 'muse-glimmer-1.5:30b', name: 'Muse Glimmer 1.5', by: 'Meta', brand: 'meta', line: 'Made for agents and code. Sees pictures' },
  { tag: 'gemma4:26b', name: 'Gemma 4 26B', by: 'Google', brand: 'googlegemini', line: 'Good all-rounder that leaves room for other apps' },
  { tag: 'gemma4:12b', name: 'Gemma 4 12B', by: 'Google', brand: 'googlegemini', line: 'For computers with 16 GB', small: true },
  { tag: 'gpt-oss:20b', name: 'gpt-oss 20B', by: 'OpenAI', brand: 'openai', line: 'The smaller open model from OpenAI', small: true },
  { tag: 'qwen3.8:27b', name: 'Qwen3.8 27B', by: 'Qwen', brand: 'qwen', line: 'Strong all-rounder. Good with tools' },
  { tag: 'mistral-5-nano', name: 'Mistral 5 Nano', by: 'Mistral AI', brand: 'mistralai', line: 'Made to run on one graphics card' },
  { tag: 'nemotron-3.5-super:120b', name: 'Nemotron 3.5 Super', by: 'NVIDIA', brand: 'nvidia', line: 'NVIDIA’s big one, for hard jobs. Sees pictures' },
  { tag: 'gpt-oss:120b', name: 'gpt-oss 120B', by: 'OpenAI', brand: 'openai', line: 'OpenAI’s open model for hard reasoning' },
];
const sameTag = (a: string, b: string): boolean => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');
export const hasModel = (d: LocalDetectView | null, tag: string): boolean => !!d?.ollama.models.some((m) => sameTag(m, tag));
export const gb = (bytes: number): string => `${bytes >= 10e9 ? Math.round(bytes / 1e9) : (bytes / 1e9).toFixed(1)} GB`;

/** Whether a model fits, from what it weighs and the memory here. A model needs a bit more room than its file. */
export function fits(bytes: number | null | undefined, d: LocalDetectView | null): { ok: boolean; tight: boolean; needGb: number; haveGb: number; words: string } | null {
  if (!bytes || !d) return null;
  const needGb = Math.ceil((bytes / 1e9) * 1.15 + 1);
  const haveGb = Math.round(d.hardware.ramMb / 1024);
  const ok = needGb <= haveGb * 0.9;
  const tight = ok && needGb > haveGb * 0.6;
  return { ok, tight, needGb, haveGb, words: !ok ? 'Too big' : tight ? 'Tight fit' : 'Fits' };
}
const modelListing = (m: LocalModel, d: LocalDetectView | null): Listing => ({
  id: `model:${m.tag}`,
  shelf: 'models',
  sub: m.small ? 'Small' : 'Runs on This Computer',
  name: m.name,
  line: m.line,
  about: `${m.line}. It runs on this computer, through Ollama, and what you ask it never leaves. Agents use it for free`,
  kind: 'Runs here',
  mark: { k: 'brand', id: m.brand },
  maker: m.by,
  ours: false,
  have: hasModel(d, m.tag),
  touch: [['no', 'The internet. It runs fully offline']],
  model: m,
});

/* ---- packages ---- */

export type Language = 'Python' | 'TypeScript' | 'Rust' | 'Go';
export interface Pack {
  lang: Language;
  version: string;
  from: string;
  /** Go's full name for it. */
  path?: string;
  /** How it is used, when that isn't its own name. */
  use?: string;
}
export const LANG_BRAND: Record<Language, string> = { Python: 'python', TypeScript: 'typescript', Rust: 'rust', Go: 'go' };
const pk = (name: string, lang: Language, version: string, line: string, more: { path?: string; use?: string; robots?: true } = {}): Listing => ({
  id: `pkg:${name}`,
  shelf: 'lob',
  sub: lang,
  name,
  line,
  about: `${line}. It comes from ${FROM[lang]}, pinned to the version you add so it can’t change under you`,
  kind: version,
  mark: { k: 'brand', id: LANG_BRAND[lang] },
  maker: FROM[lang],
  ours: false,
  have: false,
  touch: [
    ['yes', 'What your project can already use'],
    ['no', 'Anything outside that project'],
  ],
  pack: { lang, version, from: FROM[lang], ...(more.path ? { path: more.path } : {}), ...(more.use ? { use: more.use } : {}) },
  ...(more.robots ? { robots: true } : {}),
});
const FROM: Record<Language, string> = { Python: 'pypi.org', TypeScript: 'npmjs.com', Rust: 'crates.io', Go: 'pkg.go.dev' };
export const PACKS: readonly Listing[] = [
  pk('requests', 'Python', '2.34.2', 'Ask websites and services for data'),
  pk('pandas', 'Python', '3.1.2', 'Work with tables and spreadsheets'),
  pk('numpy', 'Python', '2.5.5', 'Fast maths on lots of numbers'),
  pk('pydantic', 'Python', '2.14.4', 'Check that data has the right shape'),
  pk('pypdf', 'Python', '7.4.2', 'Read, split and join PDF files'),
  pk('zod', 'TypeScript', '4.6.7', 'Check that data has the right shape'),
  pk('react', 'TypeScript', '19.3.1', 'Build screens out of parts'),
  pk('express', 'TypeScript', '5.3.0', 'A small web server'),
  pk('vite', 'TypeScript', '8.4.6', 'See your page change as you type'),
  pk('date-fns', 'TypeScript', '4.4.0', 'Work with dates and times'),
  pk('serde', 'Rust', '1.0.230', 'Turn data into text and back'),
  pk('tokio', 'Rust', '1.55.0', 'Do many things at once'),
  pk('reqwest', 'Rust', '0.13.5', 'Ask websites and services for data'),
  pk('rusqlite', 'Rust', '0.44.0', 'Use a SQLite database'),
  pk('cobra', 'Go', '1.10.2', 'Build commands for the terminal', { path: 'github.com/spf13/cobra' }),
  pk('gin', 'Go', '1.12.0', 'A fast web server', { path: 'github.com/gin-gonic/gin' }),
  pk('pgx', 'Go', '5.14.0', 'Talk to a PostgreSQL database', { path: 'github.com/jackc/pgx/v5' }),
  pk('lerobot', 'Python', '0.7.1', 'Teach real robots from examples', { robots: true }),
  pk('mujoco', 'Python', '4.2.0', 'Try a robot in a physics simulator first', { robots: true }),
  pk('gymnasium', 'Python', '1.4.0', 'Worlds for training and testing robots', { robots: true }),
  pk('rerun-sdk', 'Python', '0.47.0', 'See what a robot saw, on a timeline', { use: 'import rerun as rr', robots: true }),
  pk('roslibpy', 'Python', '2.1.0', 'Talk to ROS from any computer', { robots: true }),
  pk('opencv-python', 'Python', '5.1.0.95', 'Find things in pictures and video', { use: 'import cv2', robots: true }),
  pk('pyserial', 'Python', '3.5', 'Talk to boards over a cable', { use: 'import serial', robots: true }),
  pk('roslib', 'TypeScript', '2.1.0', 'Talk to ROS from a web page', { use: 'import * as ROSLIB from "roslib"', robots: true }),
  pk('r2r', 'Rust', '0.9.7', 'Write ROS 2 nodes in Rust', { robots: true }),
  pk('serialport', 'Rust', '4.10.1', 'Talk to boards over a cable', { robots: true }),
];
/** The file a language keeps its packages in, and how one is used. */
export const PACK_FILE: Record<Language, string> = { Python: 'requirements.txt', TypeScript: 'package.json', Rust: 'Cargo.toml', Go: 'go.mod' };
export const useLine = (l: Listing): string => {
  const { lang, path, use } = l.pack!;
  if (use) return use;
  if (lang === 'Python') return `import ${l.name}`;
  if (lang === 'TypeScript') return l.name === 'zod' ? 'import { z } from "zod"' : `import ${l.name === 'date-fns' ? '{ format }' : l.name} from "${l.name}"`;
  return lang === 'Rust' ? `use ${l.name}::*;` : `import "${path}"`;
};
export const packLine = (l: Listing): string => {
  const { lang, version, path } = l.pack!;
  return lang === 'Python' ? `${l.name}==${version}` : lang === 'TypeScript' ? `"${l.name}": "${version}"` : lang === 'Rust' ? `${l.name} = "${version}"` : `require ${path} v${version}`;
};
/** The project's own file with the package in it. Null: it is there already. Throws when the file can't be read. */
export function withPack(was: string | null, l: Listing): string | null {
  const { lang, version, path } = l.pack!;
  const text = was ?? '';
  const end = text && !text.endsWith('\n') ? `${text}\n` : text;
  if (lang === 'TypeScript') {
    const j = JSON.parse(text.trim() || '{}') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    if (j.dependencies?.[l.name] || j.devDependencies?.[l.name]) return null;
    const dependencies = Object.fromEntries(Object.entries({ ...j.dependencies, [l.name]: version }).sort(([a], [b]) => a.localeCompare(b)));
    return `${JSON.stringify({ ...j, dependencies }, null, /^\{\s*\n(\t| +)/.exec(text)?.[1] ?? 2)}\n`;
  }
  const quoted = l.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (lang === 'Python') return new RegExp(`^${quoted}\\s*([=<>~!\\[]|$)`, 'im').test(text) ? null : `${end}${packLine(l)}\n`;
  if (lang === 'Rust') {
    if (new RegExp(`^${quoted}\\s*=`, 'm').test(text)) return null;
    return /^\[dependencies\][^\n]*$/m.test(text) ? end.replace(/^(\[dependencies\][^\n]*)$/m, `$1\n${packLine(l)}`) : `${end}${end ? '\n' : ''}[dependencies]\n${packLine(l)}\n`;
  }
  return text.includes(`${path} v`) ? null : `${end}${end ? '\n' : ''}require ${path} v${version}\n`;
}

/* ---- services ---- */

const HUES = 6;
export const toneOf = (name: string): number => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % HUES;
const titled = (words: string): string => words.replace(/[-_.]+/g, ' ').trim().replace(/^\w|\s\w/g, (c) => c.toUpperCase());
/** What a service is, from its own address: `/v1/data/city-weather` is City Weather. One company sells many, and its name alone would be on all of them. */
export function serviceName(url: string): string {
  const u = new URL(url);
  const words = u.pathname.split('/').filter((x) => /^[a-z][\w.-]{2,30}$/i.test(x) && !/^(api|v\d+|x402|functions|tools?|services?|paid|public|index|resource|data)$/i.test(x));
  return titled(words.at(-1) ?? u.hostname.replace(/^(www|api)\./, '').split('.')[0]!);
}
export function serviceListing(s: PaidService, approved: readonly ApprovedPayee[]): Listing {
  const label = s.host.replace(/^(www|api)\./, '');
  const name = serviceName(s.url);
  return {
    id: `service:${s.url}`,
    shelf: 'services',
    sub: /\b(convert|pdf|image|generate|translate|validate|check|send|render|tool)/i.test(s.description) ? 'Tools' : 'Data',
    name,
    line: s.description.split(/(?<!\b(?:e\.g|i\.e|vs|approx)\.)(?<=\.) /)[0]!.replace(/\.$/, '') || label,
    about: `${s.description.replace(/\.?$/, '.')} Agents pay ${s.prices.join(' or ') || 'by the call'} from their own wallet. You say yes to it once, up to an amount you see, and anything over that asks again. Nothing installs on this computer`,
    kind: s.usd === null ? 'Priced by the call' : `$${s.usd} a call`,
    mark: { k: 'letter', name, tone: toneOf(s.host) },
    maker: label,
    ours: false,
    have: approved.some((a) => a.id === s.host),
    ...(s.payable ? {} : { cannot: 'It takes real money only, and agents here pay with test money until Wallet leaves the test network' }),
    touch: [
      ['yes', 'What an agent sends it to look up'],
      ['ask', 'Being paid more than you said yes to'],
      ['no', 'Your wallet, or anything on this computer'],
    ],
    service: s,
  };
}

/* ---- all of it ---- */

export interface World {
  catalog: readonly ConnectorCatalogEntry[];
  connectors: readonly Connector[];
  library: readonly SkillLibraryEntry[];
  skills: readonly Skill[];
  updates: readonly SkillUpdate[];
  /** Ids of the templates agents here were made from. */
  made: ReadonlySet<string>;
  /** Coding agents that are logged in. */
  coders: ReadonlySet<string>;
  detect: LocalDetectView | null;
  services: readonly PaidService[];
  approved: readonly ApprovedPayee[];
  walls: readonly WallInfo[];
  /** Names of the Astac programs that are agents here. */
  programs: ReadonlySet<string>;
}
export function listings(w: World): Listing[] {
  const own = (w.detect?.ollama.models ?? []).filter((m) => !LOCAL.some((l) => sameTag(l.tag, m)));
  return [
    ...BOT_TEMPLATES.map((t) => agentListing(t, w.made)),
    ...PROGRAMS.map((x) => programListing(x, w.programs)),
    ...TEAM_TEMPLATES.map(
      (t): Listing => ({
        id: `team:${t.id}`,
        shelf: 'agents',
        sub: 'Agent Teams',
        name: `${t.name} team`,
        line: t.blurb.replace(/\.$/, ''),
        about: `${t.blurb} ${t.purpose}`,
        kind: `Agent team · ${t.agents.length} agents`,
        mark: { k: 'face', id: t.lead, name: t.name, avatar: templateAvatar(t.lead) },
        maker: null,
        ours: true,
        have: false,
        touch: t.agents.flatMap((id) => BOT_TEMPLATES.filter((x) => x.id === id).flatMap(draftTouch)).filter((x, i, all) => all.findIndex((y) => y[1] === x[1]) === i && !(x[0] === 'no' && x[1] === 'Touch money' && all.some((y) => y[0] === 'ask' && /pay/i.test(y[1])))),
        team: t.id,
      }),
    ),
    ...CODERS.map(
      (c): Listing => ({
        id: `coder:${c.id}`,
        shelf: 'agents',
        sub: 'Outside Agents',
        name: c.name,
        line: `${c.by}’s coding agent, running under LobstackOS rules`,
        about: `${c.by}’s own coding agent, on the plan you have there. It works in projects you give it, every command and change gets a receipt, and it asks before anything that changes things outside them`,
        kind: 'Your own plan',
        mark: { k: 'brand', id: c.brand },
        maker: c.by,
        ours: false,
        have: w.coders.has(c.plan),
        touch: [
          ['ask', 'Folders you give it'],
          ['ask', 'Commands that change things'],
          ['no', 'Anything outside its folders'],
        ],
      }),
    ),
    ...appItems(w.catalog, w.connectors)
      .sort((a, b) => Number(a.soon) - Number(b.soon))
      .map((a) => appListing(a, w.connectors)),
    ...(w.catalog.length > 0 ? [MARKETS] : []),
    ...w.services.map((s) => serviceListing(s, w.approved)),
    ...LOCAL.map((m) => modelListing(m, w.detect)),
    ...own.map((tag) => modelListing({ tag, name: tag.replace(/:latest$/, ''), by: 'Ollama', brand: 'ollama', line: 'A model you already have in Ollama' }, w.detect)),
    ...PACKS,
    ...skillItems(w.library, w.skills).map((s) => skillListing(s, w.skills, w.updates)),
    ...w.walls.map(
      (x): Listing => ({
        id: `look:${x.id}`,
        shelf: 'looks',
        sub: x.set,
        name: x.name,
        line: x.line,
        about: `${x.line}. ${x.set === 'Live' ? 'It’s drawn as you watch, stops while its window is hidden, and holds still with motion turned off' : x.ink ? 'Made for LobstackOS. Names on your desktop turn light or dark to suit it' : 'Made for LobstackOS. It follows light and dark by itself'}`,
        kind: x.set === 'Live' ? 'Live wallpaper' : 'Wallpaper',
        mark: { k: 'wall', wall: x.id },
        maker: null,
        ours: true,
        have: true,
        touch: [['no', 'Anything. It’s a picture']],
        wall: x.id,
        ...(x.set === 'Robotics' ? { robots: true } : {}),
      }),
    ),
  ];
}

/** Every word, in any order, over everything a listing says. An app and a playbook know more words for themselves. */
export function find(all: readonly Listing[], typed: string): Listing[] {
  const q = typed.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hit = (l: Listing): boolean => {
    const hay = `${l.name} ${l.line} ${l.about} ${l.sub} ${l.kind} ${l.maker ?? 'Lobstack'} ${SHELVES[l.shelf].name}${l.robots ? ' robotics robots ros' : ''}${l.wall ? ' wallpaper theme look' : ''}`.toLowerCase();
    return words.every((w) => hay.includes(w)) || (l.app ? matchesSearch(l.app, q) : l.skill ? matchesSearch(l.skill, q) : false);
  };
  const rank = (l: Listing): number => (l.name.toLowerCase().startsWith(q) ? 0 : l.name.toLowerCase().includes(q) ? 1 : 2);
  return all.filter(hit).map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l);
}
