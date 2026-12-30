/**
 * A bot's picture.
 *
 * `Bot.avatar` is one of three things:
 *
 *   - null: the picture its id lands on (`autoAvatar`), or its
 *     job's face when a template made it (`botFace`).
 *   - `stock:<face>`: a picture the person picked, or a template's job face.
 *   - a `data:` URL of a small raster image the person uploaded.
 *
 * WHY AN UPLOAD IS STORED INLINE, WHEN ATTACHMENTS ARE NOT
 *
 * Attachments are served by URL because a 5MB screenshot inline would be 6.7MB
 * of base64 in every thread payload. An avatar is not that: the client crops
 * and scales it to 128px WebP before it leaves the window, which is a few
 * kilobytes, capped below at `MAX_AVATAR_CHARS`. Inline, it needs no route, no
 * blob cache and no CSP change (`img-src` already has `data:`), and it reaches
 * a remote daemon's clients the same way the bot's name does.
 *
 * WHY THE BYTES ARE CHECKED, NOT JUST THE PREFIX
 *
 * The value is rendered as an `<img src>`. SVG is refused for the reason it is
 * refused everywhere in this product -- it is a document that carries script --
 * and a `data:image/png` prefix on SVG bytes is exactly how that would be tried.
 * So the declared type must match the file's own magic number.
 */

import { BOT_TEMPLATES } from './templates.js';
import { isOutsideAgentModel } from './outsideAgent.js';

/**
 * The pictures an agent can have: a line drawing on a soft disc, drawn by the
 * client (ui components/agentLook.ts, 2026-12-26). The ids are from the set
 * before it, Lob's twelve antenna tips, and stay because agents store them.
 *
 * A stored value is `stock:<tip>`. The ORDER is load-bearing: `autoAvatar`
 * indexes into it, so reordering or removing one changes the face of every
 * agent that never picked its own. Add at the end.
 */
export const LOB_TIPS = [
  { id: 'sphere', name: 'Teal sphere', colour: 'teal' },
  { id: 'star', name: 'Periwinkle star', colour: 'periwinkle' },
  { id: 'ring', name: 'Orange ring', colour: 'orange' },
  { id: 'bolt', name: 'Violet bolt', colour: 'violet' },
  { id: 'leaf', name: 'Lime leaf', colour: 'lime' },
  { id: 'diamond', name: 'Cyan diamond', colour: 'cyan' },
  { id: 'heart', name: 'Pink heart', colour: 'pink' },
  { id: 'spark', name: 'Coral spark', colour: 'coral' },
  { id: 'cube', name: 'Indigo cube', colour: 'indigo' },
  { id: 'moon', name: 'Lavender moon', colour: 'lavender' },
  { id: 'cone', name: 'Aqua cone', colour: 'aqua' },
  { id: 'flower', name: 'Rose flower', colour: 'rose' },
] as const;

export type LobTipId = (typeof LOB_TIPS)[number]['id'];

/**
 * A picture for a job: the one an agent has when it is made from one of these templates
 * (`BOT_TEMPLATES` ids), never offered for any other. Stored as `stock:<job>`
 * when the agent is made, so it survives the role being edited; an agent made
 * before that is recognised by its role (`botFace`).
 */
export const LOB_JOBS = [
  { id: 'headset', name: 'Headset', template: 'help-desk' },
  { id: 'glasses', name: 'Glasses', template: 'counsel' },
  { id: 'pencil', name: 'Pencil', template: 'content' },
  { id: 'hardhat', name: 'Hard hat', template: 'ops' },
  { id: 'eyeshade', name: 'Eyeshade', template: 'ledger' },
  { id: 'bowtie', name: 'Bow tie', template: 'pipeline' },
] as const;

export type LobJobId = (typeof LOB_JOBS)[number]['id'];

/** Any picture an agent can have. */
export type LobFaceId = LobTipId | LobJobId;

/** The faces a person can pick: the tips. Jobs come only from a template. */
export const STOCK_AVATARS = LOB_TIPS;

/** @deprecated The name from when faces were colours; a face id now. */
export type StockAvatarId = LobFaceId;

/** The job face for an agent template, or null when that job has none. */
export function jobForTemplate(templateId: string | null | undefined): LobJobId | null {
  return LOB_JOBS.find((j) => j.template === templateId)?.id ?? null;
}

/** The value `bot.create` stores for an agent made from a template: its job's face, or nothing. */
export function templateAvatar(templateId: string | null | undefined): string | null {
  const face = jobForTemplate(templateId) ?? (templateId && Object.hasOwn(TEMPLATE_TIPS, templateId) ? TEMPLATE_TIPS[templateId] : null);
  return face ? `stock:${face}` : null;
}

/** Templates whose own picture is one anybody can pick: Research is a magnifier, a bug fixer is code. */
const TEMPLATE_TIPS: Readonly<Record<string, LobTipId>> = {
  research: 'bolt',
  'reply-drafter': 'sphere',
  'bug-fixer': 'cube',
  'robot-keeper': 'ring',
  chaser: 'ring',
};

/**
 * The eleven colours of the set before this one (2026-10-31 to 2026-12-02),
 * as the tip that replaces each: the nearest hue, so an agent somebody
 * dressed in blue is still the bluish one. There was no grey tip to give
 * slate, so it takes the quietest.
 */
const COLOUR_TIPS = {
  blue: 'star',
  teal: 'sphere',
  violet: 'bolt',
  apricot: 'ring',
  sky: 'diamond',
  magenta: 'flower',
  indigo: 'cube',
  mint: 'cone',
  purple: 'moon',
  pink: 'heart',
  slate: 'moon',
} as const satisfies Record<string, LobTipId>;

type LegacyColour = keyof typeof COLOUR_TIPS;

/**
 * Every key an earlier set stored, as the colour that replaced it then (and
 * through `COLOUR_TIPS`, the tip that replaces it now). Stored values are
 * never rewritten: a bot saved as `stock:fox` keeps that string, the daemon
 * still accepts it, and every client draws the ring for it. So an older
 * daemon, a pack exported last week and a new client agree without a
 * migration.
 *
 *   - the first set, 24 animals and objects (shipped 2026-10-12);
 *   - two sets that lived only on branches on 2026-10-30: sixteen creatures,
 *     then Lob in twelve head shapes, stored as `<shape>` or `<shape>-<1..11>`.
 *     A shape with a slot number takes the slot's colour (`SLOTS`);
 *   - the eleven colours themselves (`COLOUR_TIPS`).
 *
 * `bolt` and `spark` from the first set are tips now, and read as those tips:
 * a bolt was a bolt then too.
 */
export const LEGACY_AVATARS: Readonly<Record<string, LegacyColour>> = {
  // The first set.
  robot: 'slate',
  cat: 'apricot',
  fox: 'apricot',
  owl: 'purple',
  bear: 'apricot',
  rabbit: 'pink',
  penguin: 'indigo',
  octopus: 'magenta',
  frog: 'mint',
  bird: 'sky',
  whale: 'blue',
  dog: 'apricot',
  panda: 'slate',
  lion: 'apricot',
  alien: 'mint',
  ghost: 'violet',
  astronaut: 'blue',
  mushroom: 'pink',
  cactus: 'mint',
  rocket: 'indigo',
  planet: 'violet',
  bulb: 'apricot',
  // The sixteen creatures.
  lob: 'blue',
  antenna: 'sky',
  visor: 'slate',
  bun: 'violet',
  tufts: 'magenta',
  crest: 'blue',
  sprout: 'teal',
  drop: 'indigo',
  gear: 'violet',
  wisp: 'purple',
  orbit: 'sky',
  horns: 'pink',
  beanie: 'blue',
  jelly: 'magenta',
  hop: 'pink',
  // The twelve shapes, each in its own slot's colour.
  round: 'blue',
  squircle: 'sky',
  tall: 'violet',
  wide: 'teal',
  egg: 'magenta',
  dome: 'indigo',
  hex: 'blue',
  cloud: 'purple',
  shield: 'violet',
  peak: 'pink',
  screen: 'slate',
  octo: 'sky',
};

/** The shapes set's colour slots, 1..11, as colours. */
const SLOTS: readonly LegacyColour[] = [
  'teal', 'sky', 'blue', 'blue', 'indigo', 'violet', 'violet', 'purple', 'magenta', 'pink', 'slate',
];

const SHAPES = new Set(['round', 'squircle', 'tall', 'wide', 'egg', 'dome', 'hex', 'cloud', 'shield', 'peak', 'screen', 'octo']);

/** The part after `stock:`, current or legacy, as the face to draw; null if neither. */
export function stockAvatarId(key: string): LobFaceId | null {
  if (LOB_TIPS.some((a) => a.id === key) || LOB_JOBS.some((a) => a.id === key)) return key as LobFaceId;
  if (Object.hasOwn(COLOUR_TIPS, key)) return COLOUR_TIPS[key as LegacyColour];
  const slot = /^([a-z]+)-(\d{1,2})$/.exec(key);
  if (slot) {
    const n = Number(slot[2]);
    return SHAPES.has(slot[1]!) && n >= 1 && n <= SLOTS.length ? COLOUR_TIPS[SLOTS[n - 1]!] : null;
  }
  const colour = Object.hasOwn(LEGACY_AVATARS, key) ? LEGACY_AVATARS[key] : undefined;
  return colour ? COLOUR_TIPS[colour] : null;
}

/** FNV-1a, 32-bit. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Murmur3's finalizer. FNV-1a's low bits are weak for short ids that differ
 * only in their last character (`bot_1`, `bot_2`), and the index below is
 * taken from the low bits, so they are mixed first.
 */
function avalanche(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The tip a bot wears until someone picks one: a pure function of its id.
 * No schema change and nothing to sync -- two clients agree without
 * exchanging anything, and a rename leaves it alone. A test pins a few ids so
 * a change here cannot quietly change every bot's face.
 */
export function autoAvatar(id: string): LobTipId {
  return LOB_TIPS[avalanche(fnv1a(`face/${id}`)) % LOB_TIPS.length]!.id;
}

/** What to draw for an agent. */
export type BotFace =
  | { kind: 'lob'; id: LobFaceId }
  | { kind: 'image'; src: string }
  /** An outside agent (`acp:` model): its maker's mark, or its initials. */
  | { kind: 'outside' }
  /** No identity yet: a placeholder. */
  | { kind: 'none' };

/** The roles of the job templates, lower-cased, as their job faces. Built on first use. */
let jobRoles: Map<string, LobJobId> | null = null;

function jobByRole(role: string): LobJobId | null {
  if (!jobRoles) {
    jobRoles = new Map();
    for (const t of BOT_TEMPLATES) {
      const job = jobForTemplate(t.id);
      if (job) jobRoles.set(t.role.trim().toLowerCase(), job);
    }
  }
  return jobRoles.get(role.trim().toLowerCase()) ?? null;
}

/**
 * An agent's face, from what is known about it. In order:
 *
 *   1. an outside agent (its model is `acp:<id>`) keeps its maker's mark: it is someone
 *      else's program, and dressing it as ours would say otherwise. An image
 *      the person uploaded still wins, being their own choice;
 *   2. the picture the person chose (`stock:` or an upload);
 *   3. a job face, when its role is still exactly the one a job template
 *      gave it (agents made before templates stamped their face);
 *   4. a tip from its id -- or from its name when it has no id yet.
 */
export function botFace(bot: {
  id?: string | null;
  name?: string | null;
  avatar?: string | null;
  role?: string | null;
  model?: string | null;
}): BotFace {
  const picture = readAvatar(bot.avatar);
  if (picture.kind === 'image') return picture;
  if (isOutsideAgentModel(bot.model)) return { kind: 'outside' };
  if (picture.kind === 'stock') return { kind: 'lob', id: picture.id };
  const job = bot.role ? jobByRole(bot.role) : null;
  if (job) return { kind: 'lob', id: job };
  if (bot.id) return { kind: 'lob', id: autoAvatar(bot.id) };
  const name = bot.name?.trim();
  return name ? { kind: 'lob', id: autoAvatar(`name/${name}`) } : { kind: 'none' };
}

/** About 36KB of image. A 128px WebP is a tenth of that. */
export const MAX_AVATAR_CHARS = 48_000;

const RASTER = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** What a stored avatar value is. `invalid` covers anything unrecognised. */
export type AvatarKind =
  | { kind: 'none' }
  | { kind: 'stock'; id: LobFaceId }
  | { kind: 'image'; src: string }
  | { kind: 'invalid' };

export function readAvatar(value: string | null | undefined): AvatarKind {
  if (!value) return { kind: 'none' };
  if (value.startsWith('stock:')) {
    const id = stockAvatarId(value.slice('stock:'.length));
    return id ? { kind: 'stock', id } : { kind: 'invalid' };
  }
  return avatarProblem(value) === null ? { kind: 'image', src: value } : { kind: 'invalid' };
}

/**
 * Why a value cannot be a bot's avatar, or null when it can.
 *
 * Runs on the daemon for every write. `atob` rather than `Buffer` so core
 * stays usable in the browser too.
 */
export function avatarProblem(value: string | null): string | null {
  if (value === null) return null;
  if (value.startsWith('stock:')) {
    return stockAvatarId(value.slice('stock:'.length)) ? null : 'That picture isn’t one of the stock avatars.';
  }
  if (value.length > MAX_AVATAR_CHARS) return 'That picture is too large. Choose a smaller one.';
  const m = RASTER.exec(value);
  if (!m) return 'A picture must be a PNG, JPEG or WebP image.';
  let head: string;
  try {
    head = atob(m[2]!.slice(0, 24));
  } catch {
    return 'That picture could not be read.';
  }
  const bytes = Array.from(head, (ch) => ch.charCodeAt(0));
  const type = m[1];
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp = head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP';
  const ok = (type === 'png' && isPng) || (type === 'jpeg' && isJpeg) || (type === 'webp' && isWebp);
  return ok ? null : 'That file is not the kind of image it says it is.';
}
