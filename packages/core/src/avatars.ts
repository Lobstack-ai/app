/**
 * A bot's picture.
 *
 * `Bot.avatar` is one of three things:
 *
 *   - null: Lob in the shape and colour its id lands on (`autoAvatar`). The
 *     default, and what every bot made before avatars existed keeps.
 *   - `stock:<shape>` or `stock:<shape>-<hue>`: a Lob the person picked.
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

/**
 * Lob, Lobstack's mascot, in twelve head shapes (2026-10-30).
 *
 * Every agent is the same character -- the same eyes, the same smile, the same
 * claw-tipped antenna -- in a head shape and a colour of its own. One mascot
 * people learn to recognise as "an agent", and enough variety (12 shapes x 11
 * colours) that the agents in a workspace are still told apart at a glance.
 *
 * A stored value is `stock:<shape>` (the shape in its own colour) or
 * `stock:<shape>-<hue>`. `hue` is 1..11, the `--av-N-*` palette in tokens.css:
 * cool hues and a slate, never red (errors) and never gold (a person's yes).
 *
 * The ORDER of both lists is load-bearing: `autoAvatar` indexes into them, so
 * reordering or removing an entry changes the face of every agent that never
 * picked its own. Add at the end.
 */
export const STOCK_AVATARS = [
  { id: 'round', name: 'Round', hue: 4 },
  { id: 'squircle', name: 'Squircle', hue: 2 },
  { id: 'tall', name: 'Tall', hue: 7 },
  { id: 'wide', name: 'Wide', hue: 1 },
  { id: 'egg', name: 'Egg', hue: 9 },
  { id: 'dome', name: 'Dome', hue: 5 },
  { id: 'hex', name: 'Hex', hue: 3 },
  { id: 'cloud', name: 'Cloud', hue: 8 },
  { id: 'shield', name: 'Shield', hue: 6 },
  { id: 'peak', name: 'Peak', hue: 10 },
  { id: 'screen', name: 'Screen', hue: 11 },
  { id: 'octo', name: 'Octagon', hue: 2 },
] as const;

export type StockAvatarId = (typeof STOCK_AVATARS)[number]['id'];

/** The colours, by slot. Names are for the picker's labels. */
export const AVATAR_HUES = [
  'Teal', 'Sky', 'Azure', 'Blue', 'Indigo', 'Iris', 'Violet', 'Grape', 'Orchid', 'Pink', 'Slate',
] as const;

/**
 * Keys from earlier sets, each mapped to a head shape. Stored values are never
 * rewritten: a bot saved as `stock:fox` keeps that string, the daemon still
 * accepts it, and every client draws Lob in the Peak shape for it. So an older
 * daemon, a pack exported last week and a new client agree without a migration.
 *
 *   - the first set, 24 animals and objects (2026-10-12 to 10-30, shipped);
 *   - the interim set of 16 different creatures (2026-10-30, one commit on a
 *     branch, replaced the same day by this one).
 */
export const LEGACY_AVATARS: Readonly<Record<string, StockAvatarId>> = {
  // The first set.
  robot: 'screen',
  bolt: 'squircle',
  cat: 'peak',
  fox: 'peak',
  owl: 'shield',
  bear: 'wide',
  rabbit: 'tall',
  penguin: 'egg',
  octopus: 'cloud',
  frog: 'wide',
  bird: 'egg',
  whale: 'wide',
  dog: 'round',
  panda: 'round',
  lion: 'octo',
  alien: 'egg',
  ghost: 'dome',
  astronaut: 'screen',
  mushroom: 'dome',
  cactus: 'tall',
  rocket: 'peak',
  planet: 'round',
  bulb: 'egg',
  spark: 'hex',
  // The interim set ('spark' is in both, and maps the same).
  lob: 'round',
  antenna: 'squircle',
  visor: 'screen',
  bun: 'wide',
  tufts: 'peak',
  crest: 'shield',
  sprout: 'egg',
  drop: 'egg',
  gear: 'octo',
  wisp: 'dome',
  orbit: 'round',
  horns: 'squircle',
  beanie: 'dome',
  jelly: 'cloud',
  hop: 'tall',
};

/** A shape id, current or legacy, as the shape to draw; null if neither. */
export function stockAvatarId(id: string): StockAvatarId | null {
  if (STOCK_AVATARS.some((a) => a.id === id)) return id as StockAvatarId;
  return LEGACY_AVATARS[id] ?? null;
}

/** One avatar: a head shape in a colour slot. */
export interface StockAvatar {
  id: StockAvatarId;
  hue: number;
}

/** A shape's own colour (1..11). */
export function avatarHue(id: StockAvatarId): number {
  return STOCK_AVATARS.find((a) => a.id === id)?.hue ?? 11;
}

/** `stock:<shape>-<hue>`, or `stock:<shape>` when the colour is the shape's own. */
export function stockValue(a: StockAvatar): string {
  return a.hue === avatarHue(a.id) ? `stock:${a.id}` : `stock:${a.id}-${a.hue}`;
}

/** The part after `stock:`, read; null when it is not one we can draw. */
function readStock(rest: string): StockAvatar | null {
  const m = /^([a-z]+)(?:-(\d{1,2}))?$/.exec(rest);
  if (!m) return null;
  const id = stockAvatarId(m[1]!);
  if (!id) return null;
  if (m[2] === undefined) return { id, hue: avatarHue(id) };
  const hue = Number(m[2]);
  return hue >= 1 && hue <= AVATAR_HUES.length ? { id, hue } : null;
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
 * only in their last character (`bot_1`, `bot_2`), and both choices below are
 * taken from low-ish bits, so they are mixed first.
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
 * The Lob a bot wears until someone picks one: a pure function of its id. No
 * schema change and nothing to sync -- two clients agree on a face without
 * exchanging anything, and a rename leaves it alone. Shape and colour read
 * different bits, so two agents with one shape usually differ in colour. A
 * test pins a few ids so a change here cannot quietly re-face every bot.
 */
export function autoAvatar(id: string): StockAvatar {
  const n = avalanche(fnv1a(`face/${id}`));
  return {
    id: STOCK_AVATARS[n % STOCK_AVATARS.length]!.id,
    hue: ((n >>> 8) % AVATAR_HUES.length) + 1,
  };
}

/** About 36KB of image. A 128px WebP is a tenth of that. */
export const MAX_AVATAR_CHARS = 48_000;

const RASTER = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** What a stored avatar value is. `invalid` covers anything unrecognised. */
export type AvatarKind =
  | { kind: 'none' }
  | ({ kind: 'stock' } & StockAvatar)
  | { kind: 'image'; src: string }
  | { kind: 'invalid' };

export function readAvatar(value: string | null | undefined): AvatarKind {
  if (!value) return { kind: 'none' };
  if (value.startsWith('stock:')) {
    const a = readStock(value.slice('stock:'.length));
    return a ? { kind: 'stock', ...a } : { kind: 'invalid' };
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
    return readStock(value.slice('stock:'.length)) ? null : 'That picture isn’t one of the stock avatars.';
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
